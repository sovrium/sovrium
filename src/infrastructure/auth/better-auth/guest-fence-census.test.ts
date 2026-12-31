/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of the guest fence: every endpoint of every plugin the app can
 * load is classified as allowed for a guest session (in the plugin's own
 * `GUEST_ALLOWED_ENDPOINTS`, with why) or fenced (below, with why). An
 * endpoint a plugin gains fails here until it is classified.
 */

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { buildAuthPlugins } from './auth'
import { createEmailHandlers } from './email-handlers'
import { GUEST_ALLOWED_ENDPOINTS, isGuestAllowedPath } from './plugins/anonymous'

/** Every plugin the app can turn on, the platform provider included (read from the environment). */
const EVERYTHING = {
  strategies: [
    { type: 'emailAndPassword' },
    { type: 'magicLink' },
    { type: 'oauth', providers: ['google'] },
    { type: 'anonymous', role: 'guest' },
    { type: 'phone', allowSignUp: true },
    { type: 'wallet', chains: ['ethereum', 'solana'] },
  ],
  roles: [{ name: 'guest', level: 5 }],
  twoFactor: { issuer: 'Cabinet', phone: true },
  emailTemplates: { emailOtp: { subject: 'Your code', text: 'Your code is $otp' } },
  apiKeys: true,
  passkeys: true,
  oauthServer: true,
  deviceAuthorization: true,
  sso: [
    {
      id: 'okta',
      type: 'oidc',
      label: 'Okta',
      domains: ['cabinet.example'],
      oidc: { issuer: 'https://idp.example', clientId: 'id', clientSecret: 'secret' },
    },
  ],
} as never

const PLATFORM_ENV = {
  SOVRIUM_PLATFORM_SSO_ISSUER: 'https://cloud.sovrium.com/api/auth',
  SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-atelier-crm-3k9q',
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-9d1f7a2c5e',
} as const

/** The endpoints a guest session never reaches, each with why. */
const GUEST_FENCED_ENDPOINTS: Readonly<Record<string, string>> = {
  '/account-info': 'reads the provider accounts of a signed-in account',
  '/list-accounts': 'lists the sign-in accounts of a signed-in account',
  '/link-social': 'attaches a provider identity to an account',
  '/unlink-account': 'detaches a sign-in account',
  '/get-access-token': "hands out a provider's token",
  '/refresh-token': "refreshes a provider's token",
  '/change-email': 'changes an address',
  '/change-password': 'changes a password',
  '/verify-password': 'checks a password the guest does not have',
  '/send-verification-email': 'mails the signed-in account, which has no address',
  '/delete-user': 'deletes an account; a guest leaves to her retention',
  '/delete-user/callback': 'deletes an account',
  '/delete-anonymous-user': "the library's own guest deletion, not used",
  '/update-session': 'writes session fields',
  '/token': 'mints a signed token for the session',
  '/jwks': 'publishes the keys of signed tokens',
  '/api-key/create': 'an API key',
  '/api-key/delete': 'an API key',
  '/api-key/get': 'an API key',
  '/api-key/list': 'an API key',
  '/api-key/update': 'an API key',
  '/two-factor/enable': 'turns on two-step verification',
  '/two-factor/disable': 'turns off two-step verification',
  '/two-factor/generate-backup-codes': 'two-step verification',
  '/two-factor/get-totp-uri': 'two-step verification',
  '/two-factor/unlock': "an administrator's unlock",
  '/passkey/generate-register-options': 'registers a passkey',
  '/passkey/verify-registration': 'registers a passkey',
  '/passkey/list-user-passkeys': 'the passkeys of an account',
  '/passkey/update-passkey': 'a passkey of an account',
  '/passkey/delete-passkey': 'a passkey of an account',
  '/phone-number/send-otp': 'a phone route: she signs out before signing in by phone',
  '/phone-number/verify': 'a phone route: she adds no number',
  '/wallet/nonce': 'a wallet route: she signs out before signing in with a wallet',
  '/sign-in/wallet': 'a wallet route: she signs out before signing in with a wallet',
  '/email-otp/change-email': 'changes an address',
  '/email-otp/request-email-change': 'changes an address',
  '/device': 'device approval',
  '/device/api-key': 'device approval',
  '/device/approve': 'device approval',
  '/device/code': 'device approval',
  '/device/decide': 'device approval',
  '/device/deny': 'device approval',
  '/device/token': 'device approval',
  '/oauth2/authorize': 'an OAuth client acting for an account',
  '/oauth2/consent': 'an OAuth consent',
  '/oauth2/continue': 'an OAuth consent',
  '/oauth2/token': 'an OAuth client',
  '/oauth2/introspect': 'an OAuth client',
  '/oauth2/revoke': 'an OAuth client',
  '/oauth2/userinfo': 'an OAuth client',
  '/oauth2/register': 'registers an OAuth client',
  '/oauth2/create-client': 'an OAuth client',
  '/oauth2/update-client': 'an OAuth client',
  '/oauth2/delete-client': 'an OAuth client',
  '/oauth2/get-client': 'an OAuth client',
  '/oauth2/get-clients': 'an OAuth client',
  '/oauth2/public-client': 'an OAuth client',
  '/oauth2/public-client-prelogin': 'an OAuth client',
  '/oauth2/client/rotate-keys': 'an OAuth client',
  '/oauth2/client/rotate-secret': 'an OAuth client',
  '/oauth2/get-consent': 'an OAuth consent',
  '/oauth2/get-consents': 'an OAuth consent',
  '/oauth2/update-consent': 'an OAuth consent',
  '/oauth2/delete-consent': 'an OAuth consent',
  '/oauth2/end-session': 'an OAuth client',
  '/oauth2/end-session/confirm': 'an OAuth client',
  '/.well-known/oauth-authorization-server': 'the OAuth server metadata',
  '/.well-known/openid-configuration': 'the OAuth server metadata',
  '/sso/saml2/sp/metadata': "the SAML service provider's metadata",
  '/sso/saml2/logout/:providerId': 'a single sign-on session she does not hold',
  '/sso/saml2/sp/slo/:providerId': 'a single sign-on session she does not hold',
  '/reference': "the library's API reference",
  '/open-api/generate-schema': "the library's API reference",
}

/** The administrator's and the organization's endpoints, fenced for a guest by their prefix. */
const FENCED_PREFIXES: Readonly<Record<string, string>> = {
  '/admin/': "the administrator's endpoints",
  '/organization/': 'a guest is not a member of the organization until she signs up',
}

const isFenced = (path: string): boolean =>
  Object.hasOwn(GUEST_FENCED_ENDPOINTS, path) ||
  Object.keys(FENCED_PREFIXES).some((prefix) => path.startsWith(prefix))

/** Every endpoint path of every plugin the app can load. */
const everyEndpoint = (): readonly string[] => {
  const auth = betterAuth({
    database: memoryAdapter({ oauthResource: [] }),
    logger: { disabled: true },
    secret: 'unit-test-secret-of-forty-characters-long!!',
    baseURL: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    plugins: buildAuthPlugins(createEmailHandlers(EVERYTHING, 'Cabinet'), EVERYTHING) as never,
  })
  return [
    ...new Set(
      Object.values(auth.api as Record<string, { readonly path?: string }>).flatMap((endpoint) =>
        endpoint.path === undefined ? [] : [endpoint.path]
      )
    ),
  ]
}

const saved = Object.fromEntries(Object.keys(PLATFORM_ENV).map((key) => [key, process.env[key]]))

describe('the guest fence', () => {
  beforeAll(() => Object.assign(process.env, PLATFORM_ENV))
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('every endpoint of every plugin is classified, allowed for a guest or fenced', () => {
    const endpoints = everyEndpoint()
    expect(endpoints.length).toBeGreaterThan(100)
    const unclassified = endpoints.filter((path) => !isGuestAllowedPath(path) && !isFenced(path))
    expect(unclassified).toEqual([])
  })

  test('no endpoint is both allowed and fenced', () => {
    expect(everyEndpoint().filter((path) => isGuestAllowedPath(path) && isFenced(path))).toEqual([])
  })

  test('every phone route is fenced for a guest', () => {
    const phone = everyEndpoint().filter((path) => /phone-number/.test(path))
    expect(phone.length).toBeGreaterThan(0)
    expect(phone.filter((path) => isGuestAllowedPath(path))).toEqual([])
  })

  test('every allowed endpoint the census names exists, so the list holds no stale entry', () => {
    const endpoints = everyEndpoint()
    const stale = Object.keys(GUEST_ALLOWED_ENDPOINTS).filter(
      (pattern) => !endpoints.some((path) => path === pattern)
    )
    expect(stale).toEqual([])
  })

  test('a parameter segment matches one segment, never more', () => {
    expect(isGuestAllowedPath('/callback/google')).toBe(true)
    expect(isGuestAllowedPath('/callback/google/extra')).toBe(false)
    expect(isGuestAllowedPath('/api-key/create')).toBe(false)
  })
})
