/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findConnectionByName } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the default OAuth2 redirect URI
 *
 * Source: docs/user-stories/as-developer/automations/connections/default-redirect-uri.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-DEFAULT-REDIRECT-URI
 * Decision: DEC-158
 *
 * The derived address must be the SAME at both ends of the flow: providers
 * compare the `redirect_uri` of the code exchange with the one the user was
 * sent with, so a default applied at the authorize step and forgotten at the
 * callback fails exactly as a missing one does.
 *
 * Two surfaces start the flow, and each derives its own callback so the user
 * lands back where they started: the app's `/api/connections/<name>/callback`,
 * and the operator console's `/api/admin/connections/<name>/callback`, which
 * returns to the console's connections page.
 */

/** A HubSpot-like connection that names no redirectUri. */
const hubspotApp = (mock: {
  getAuthorizationUrl: () => string
  getTokenUrl: () => string
}): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'hubspot',
      type: 'oauth2',
      props: {
        clientId: 'atelier-hubspot-client',
        clientSecret: 'atelier-hubspot-secret',
        authorizationUrl: mock.getAuthorizationUrl(),
        tokenUrl: mock.getTokenUrl(),
        scopes: ['crm.objects.contacts.read'],
      },
    },
  ],
})

/** The `redirect_uri` a Location header carries, decoded. */
const redirectUriOf = (location: string): string | null =>
  new URL(location).searchParams.get('redirect_uri')

test.describe('US-AUTOMATIONS-CONNECTIONS-DEFAULT-REDIRECT-URI: The Callback Address Is Derived, Not Typed', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-001: should name the app own callback address in the authorize redirect when redirectUri is left out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An OAuth2 connection that names no redirectUri
      await startServerWithSchema(hubspotApp(mockServer))
      await createAuthenticatedAdmin()

      // WHEN: An admin starts the authorization
      const response = await request.get('/api/connections/hubspot/authorize', {
        maxRedirects: 0,
      })

      // THEN: The user is sent to the provider with the app's own callback —
      // an absolute http(s) address ending in this connection's callback path
      expect(response.status()).toBe(302)
      const redirectUri = redirectUriOf(response.headers()['location'] ?? '')
      expect(redirectUri).toMatch(/^https?:\/\/[^/]+\/api\/connections\/hubspot\/callback$/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-002: should send the same derived callback address when redeeming the code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An OAuth2 connection that names no redirectUri, and an
      // authorization started by an admin
      await startServerWithSchema(hubspotApp(mockServer))
      await createAuthenticatedAdmin()
      const authorize = await request.get('/api/connections/hubspot/authorize', {
        maxRedirects: 0,
      })
      expect(authorize.status()).toBe(302)
      const location = new URL(authorize.headers()['location'] ?? '')
      const sentWith = location.searchParams.get('redirect_uri')
      const state = location.searchParams.get('state') ?? ''

      // WHEN: The provider sends the user back with a code
      await request.get(
        `/api/connections/hubspot/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
        { maxRedirects: 0 }
      )

      // THEN: The code exchange named the very address the user was sent with
      const exchange = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code'
      )
      expect(sentWith).toMatch(/\/api\/connections\/hubspot\/callback$/)
      expect(exchange.body['redirect_uri']).toBe(sentWith)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-003: should derive the console callback address when an operator connects from the console, and land back in the console',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: The same connection, with no redirectUri, connected by an
      // operator from the console rather than from the app
      await startServerWithSchema(hubspotApp(mockServer))
      await createAuthenticatedAdmin()
      const connection = await findConnectionByName(executeQuery, 'hubspot')
      expect(connection).toBeDefined()

      // WHEN: The operator starts the authorization from the console, and the
      // provider sends them back with a code
      const authorize = await request.post(`/api/admin/connections/${connection!.id}/authorize`)
      expect(authorize.status()).toBe(200)
      const { authorizationUrl } = (await authorize.json()) as { readonly authorizationUrl: string }
      const sentTo = new URL(authorizationUrl)
      const sentWith = sentTo.searchParams.get('redirect_uri')
      const state = sentTo.searchParams.get('state') ?? ''
      const callback = await request.get(
        `/api/admin/connections/hubspot/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
        { maxRedirects: 0 }
      )

      // THEN: The console flow derived the console's own callback, redeemed the
      // code with it, and brought the operator back to the console
      expect(sentWith).toMatch(/^https?:\/\/[^/]+\/api\/admin\/connections\/hubspot\/callback$/)
      const exchange = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code'
      )
      expect(exchange.body['redirect_uri']).toBe(sentWith)
      expect(callback.status()).toBe(302)
      expect(callback.headers()['location'] ?? '').toContain('/_admin/connections')
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-REGRESSION: a connection with no redirectUri completes the authorization flow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      await startServerWithSchema(hubspotApp(mockServer))
      await createAuthenticatedAdmin()
      const authorize = await request.get('/api/connections/hubspot/authorize', {
        maxRedirects: 0,
      })
      expect(authorize.status()).toBe(302)
      const location = new URL(authorize.headers()['location'] ?? '')

      await test.step('APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-001: Name the own callback', async () => {
        expect(location.searchParams.get('redirect_uri')).toMatch(
          /^https?:\/\/[^/]+\/api\/connections\/hubspot\/callback$/
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-002: Redeem with the same address', async () => {
        const state = location.searchParams.get('state') ?? ''
        await request.get(
          `/api/connections/hubspot/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
          { maxRedirects: 0 }
        )
        const exchange = await mockServer.waitForTokenRequest(
          (r) => r.grantType === 'authorization_code'
        )
        expect(exchange.body['redirect_uri']).toBe(location.searchParams.get('redirect_uri'))
      })

      await test.step('APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-003: Derive the console callback', async () => {
        await mockServer.clear()
        const connection = await findConnectionByName(executeQuery, 'hubspot')
        const consoleAuthorize = await request.post(
          `/api/admin/connections/${connection!.id}/authorize`
        )
        const { authorizationUrl } = (await consoleAuthorize.json()) as {
          readonly authorizationUrl: string
        }
        const sentTo = new URL(authorizationUrl)
        expect(sentTo.searchParams.get('redirect_uri')).toMatch(
          /\/api\/admin\/connections\/hubspot\/callback$/
        )
        const callback = await request.get(
          `/api/admin/connections/hubspot/callback?code=test-auth-code&state=${encodeURIComponent(sentTo.searchParams.get('state') ?? '')}`,
          { maxRedirects: 0 }
        )
        expect(callback.headers()['location'] ?? '').toContain('/_admin/connections')
      })
    }
  )
})
