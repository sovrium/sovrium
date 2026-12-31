/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  APPLE_CALLBACK_PATH,
  APPLE_ORIGIN,
  formPostCallbackOrigins,
  trustedOriginsForRequest,
} from './trusted-origins'
import type { Auth } from '@/domain/models/app/auth'

const withProviders = (providers: readonly string[]) =>
  ({ strategies: [{ type: 'oauth', providers }] }) as unknown as Auth

const BASE = 'https://club-lecture.example.com'

describe('formPostCallbackOrigins', () => {
  test("names Apple's callback and origin only when the app offers Apple", () => {
    expect([...formPostCallbackOrigins(withProviders(['google', 'apple']))]).toEqual([
      [APPLE_CALLBACK_PATH, APPLE_ORIGIN],
    ])
    expect(formPostCallbackOrigins(withProviders(['google'])).size).toBe(0)
    expect(formPostCallbackOrigins(undefined).size).toBe(0)
  })

  test("names each SAML provider's answer address with its sign-on origin, and no OIDC issuer", () => {
    const sso = {
      strategies: [],
      sso: [
        {
          id: 'acme-saml',
          type: 'saml',
          saml: { entryPoint: '$env.ACME_SSO_URL', entityId: 'acme', cert: 'x' },
        },
        { id: 'acme-oidc', type: 'oidc', oidc: { issuer: 'https://login.acme.example' } },
      ],
    } as unknown as Auth
    expect([
      ...formPostCallbackOrigins(sso, { ACME_SSO_URL: 'https://idp.acme.example/sso/saml' }),
    ]).toEqual([['/api/auth/sso/saml2/sp/acs/acme-saml', 'https://idp.acme.example']])
  })
})

describe('trustedOriginsForRequest', () => {
  const resolve = trustedOriginsForRequest(
    [BASE],
    formPostCallbackOrigins(withProviders(['apple']))
  )
  const post = (path: string) => new Request(`${BASE}${path}`, { method: 'POST' })

  test("adds Apple's origin for a POST to Apple's callback, and nowhere else", () => {
    expect(resolve(post(APPLE_CALLBACK_PATH))).toEqual([BASE, APPLE_ORIGIN])
    expect(resolve(post('/api/auth/callback/google'))).toEqual([BASE])
    expect(resolve(post('/api/auth/sign-in/social'))).toEqual([BASE])
    expect(resolve(post(`${APPLE_CALLBACK_PATH}/x`))).toEqual([BASE])
    expect(resolve(new Request(`${BASE}${APPLE_CALLBACK_PATH}`))).toEqual([BASE])
    expect(resolve(undefined)).toEqual([BASE])
  })

  test('adds nothing when the app does not offer Apple', () => {
    const without = trustedOriginsForRequest([BASE], formPostCallbackOrigins(undefined))
    expect(without(post(APPLE_CALLBACK_PATH))).toEqual([BASE])
  })
})

/** A sign-in POST addressed to the loopback listener, with `headers`. */
const signIn = (headers: Record<string, string>) =>
  new Request('http://127.0.0.1:3000/api/auth/sign-in/email', { method: 'POST', headers })

describe("trustedOriginsForRequest: the request's own origin", () => {
  const LOCAL = 'http://localhost:3000'
  const PUBLIC = 'https://atelier.example.com'
  const behindProxy = trustedOriginsForRequest([LOCAL], new Map(), 1)

  test('trusts an Origin naming the host the declared proxy forwarded', () => {
    const request = signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' })
    expect(behindProxy(request)).toEqual([LOCAL, PUBLIC])
  })

  test('refuses an Origin naming another host', () => {
    const request = signIn({
      origin: 'https://forged.example.net',
      'x-forwarded-host': 'atelier.example.com',
    })
    expect(behindProxy(request)).toEqual([LOCAL])
  })

  test('refuses the http form of the forwarded host when the proxy forwarded https', () => {
    const request = signIn({
      origin: 'http://atelier.example.com',
      'x-forwarded-host': 'atelier.example.com',
      'x-forwarded-proto': 'https',
    })
    expect(behindProxy(request)).toEqual([LOCAL])
  })

  test('refuses the http form of the host on a secure posture with no forwarded scheme', () => {
    const request = signIn({ origin: 'http://atelier.example.com', host: 'atelier.example.com' })
    expect(trustedOriginsForRequest([LOCAL], new Map(), 0)(request)).toEqual([LOCAL])
  })

  test('adds nothing for a request with no Origin, whatever cookie it carries', () => {
    const request = signIn({ cookie: 'x=1', 'x-forwarded-host': 'atelier.example.com' })
    expect(behindProxy(request)).toEqual([LOCAL])
  })

  test('ignores a forwarded host when no proxy is declared', () => {
    const direct = trustedOriginsForRequest([LOCAL], new Map(), 0)
    const request = signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' })
    expect(direct(request)).toEqual([LOCAL])
  })

  test('adds the origin as a browser serialises it, never the header as sent', () => {
    // The library reads `*` and `?` in a trusted entry as wildcards: the raw
    // header `https://atelier.example.com?*` would trust every origin it begins,
    // `https://atelier.example.com.attacker.example` included.
    for (const origin of [
      'https://atelier.example.com?*',
      'https://atelier.example.com/*',
      'https://user:secret@atelier.example.com',
      'https://atelier.example.com#?',
    ]) {
      const request = signIn({ origin, 'x-forwarded-host': 'atelier.example.com' })
      expect(behindProxy(request)).toEqual([LOCAL, PUBLIC])
    }
  })
})

describe('trustedOriginsForRequest: the four configurations of BASE_URL and a proxy', () => {
  const LOCAL = 'http://localhost:3000'
  const PUBLIC = 'https://atelier.example.com'
  const config = (hops: number, declared: string | undefined) =>
    trustedOriginsForRequest(declared === undefined ? [LOCAL] : [declared], new Map(), hops, {
      declaredBaseUrl: declared,
    })
  const configurations = [
    { name: 'no BASE_URL, no proxy', resolve: config(0, undefined), base: LOCAL },
    { name: 'no BASE_URL, a declared proxy', resolve: config(1, undefined), base: LOCAL },
    { name: 'BASE_URL, no proxy', resolve: config(0, PUBLIC), base: PUBLIC },
    { name: 'BASE_URL, a declared proxy', resolve: config(1, PUBLIC), base: PUBLIC },
  ] as const

  test('no BASE_URL, no proxy: an Origin naming the Host adds only that request’s own host', () => {
    const [direct] = configurations
    // A forged `Host` names the attacker's own origin: it is trusted for that
    // one request only, which is the attacker's own request.
    expect(
      direct.resolve(signIn({ origin: 'https://forged.example.net', host: 'forged.example.net' }))
    ).toEqual([LOCAL, 'https://forged.example.net'])
    expect(
      direct.resolve(signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' }))
    ).toEqual([LOCAL])
  })

  test('no BASE_URL, a declared proxy: the own forwarded origin is accepted, a foreign one refused', () => {
    const [, proxied] = configurations
    expect(
      proxied.resolve(signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' }))
    ).toEqual([LOCAL, PUBLIC])
    expect(
      proxied.resolve(
        signIn({ origin: 'https://forged.example.net', 'x-forwarded-host': 'atelier.example.com' })
      )
    ).toEqual([LOCAL])
  })

  test('BASE_URL, no proxy: an Origin naming the Host adds nothing', () => {
    const [, , direct] = configurations
    expect(
      direct.resolve(signIn({ origin: 'https://forged.example.net', host: 'forged.example.net' }))
    ).toEqual([PUBLIC])
  })

  test('BASE_URL, a declared proxy: an alias host and an http downgrade are refused', () => {
    const [, , , proxied] = configurations
    const alias = signIn({
      origin: 'https://alias.example.com',
      'x-forwarded-host': 'alias.example.com',
    })
    const downgrade = signIn({
      origin: 'http://atelier.example.com',
      'x-forwarded-host': 'atelier.example.com',
    })
    expect(proxied.resolve(alias)).toEqual([PUBLIC])
    expect(proxied.resolve(downgrade)).toEqual([PUBLIC])
    expect(
      proxied.resolve(signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' }))
    ).toEqual([PUBLIC])
  })

  test('an empty BASE_URL declares nothing', () => {
    const resolve = trustedOriginsForRequest([LOCAL], new Map(), 1, { declaredBaseUrl: '' })
    expect(resolve(signIn({ origin: PUBLIC, 'x-forwarded-host': 'atelier.example.com' }))).toEqual([
      LOCAL,
      PUBLIC,
    ])
  })

  test('a wildcard character in Origin never widens the list, in any configuration', () => {
    for (const { name, resolve, base } of configurations) {
      for (const origin of ['https://atelier.example.com?*', 'https://atelier.example.com/*']) {
        const trusted = resolve(
          signIn({ origin, host: 'atelier.example.com', 'x-forwarded-host': 'atelier.example.com' })
        )
        expect(
          trusted.some((entry) => entry.includes('*') || entry.includes('?')),
          name
        ).toBe(false)
        expect(
          trusted.every((entry) => entry === base || entry === PUBLIC),
          name
        ).toBe(true)
      }
    }
  })
})

describe('trustedOriginsForRequest: a relaxed posture compares the host only', () => {
  const LOCAL = 'http://localhost:3000'
  const relaxed = (hops: number, declaredBaseUrl?: string) =>
    trustedOriginsForRequest([LOCAL], new Map(), hops, { declaredBaseUrl, relaxedTransport: true })

  test('the https page of the addressed host is its own, though the request arrived over http', () => {
    const request = signIn({ origin: 'https://atelier.example.com', host: 'atelier.example.com' })
    expect(relaxed(0)(request)).toEqual([LOCAL, 'https://atelier.example.com'])
  })

  test('either scheme of the forwarded host, whatever scheme the proxy forwarded', () => {
    for (const origin of ['http://atelier.example.com', 'https://atelier.example.com']) {
      const request = signIn({
        origin,
        'x-forwarded-host': 'atelier.example.com',
        'x-forwarded-proto': 'https',
      })
      expect(relaxed(1)(request)).toEqual([LOCAL, origin])
    }
  })

  test('another host is still refused, and a declared BASE_URL still adds nothing', () => {
    const foreign = signIn({ origin: 'https://forged.example.net', host: 'atelier.example.com' })
    expect(relaxed(0)(foreign)).toEqual([LOCAL])
    const own = signIn({ origin: 'http://atelier.example.com', host: 'atelier.example.com' })
    expect(relaxed(0, 'https://atelier.example.com')(own)).toEqual([LOCAL])
  })
})
