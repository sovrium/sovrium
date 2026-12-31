/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the OAuth2 `provider` shorthand
 *
 * Source: docs/user-stories/as-developer/automations/connections/provider-shorthand.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-PROVIDER-SHORTHAND
 * Decision: DEC-158
 *
 * The authorize endpoint answers with a redirect and never follows it, so a
 * spec can read the provider endpoint Sovrium chose without reaching Google.
 */

/** A Google Drive connection whose endpoints are left to the provider. */
const driveApp = (props: Record<string, string> = {}): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'google-drive',
      type: 'oauth2',
      props: {
        provider: 'google',
        clientId: 'atelier-google-client',
        clientSecret: 'atelier-google-secret',
        scopes: ['https://www.googleapis.com/auth/drive.file'],
        redirectUri: 'https://atelier-marceau.example/api/connections/google-drive/callback',
        ...props,
      },
    },
  ],
})

test.describe('US-AUTOMATIONS-CONNECTIONS-PROVIDER-SHORTHAND: Name a Known Provider Instead of Its Endpoints', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-001: sends the user to Google's authorization endpoint for provider google with no endpoints",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A connection naming `provider: google` and no endpoint
      await startServerWithSchema(driveApp())
      await createAuthenticatedAdmin()

      // WHEN: An admin starts the authorization
      const response = await request.get('/api/connections/google-drive/authorize', {
        maxRedirects: 0,
      })

      // THEN: The redirect goes to Google's endpoint, carrying the client id
      expect(response.status()).toBe(302)
      const location = new URL(response.headers()['location'] ?? '')
      expect(`${location.origin}${location.pathname}`).toBe(
        'https://accounts.google.com/o/oauth2/v2/auth'
      )
      expect(location.searchParams.get('client_id')).toBe('atelier-google-client')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-002: lets an explicit authorizationUrl win over the provider endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Google connection pointed at a different authorization
      // endpoint (a Workspace proxy, say), with the token endpoint left out
      await startServerWithSchema(driveApp({ authorizationUrl: mockServer.getAuthorizationUrl() }))
      await createAuthenticatedAdmin()

      // WHEN: An admin starts the authorization
      const response = await request.get('/api/connections/google-drive/authorize', {
        maxRedirects: 0,
      })

      // THEN: The explicit endpoint is used, not Google's
      expect(response.status()).toBe(302)
      expect(response.headers()['location'] ?? '').toContain(mockServer.getAuthorizationUrl())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-003: refuses to start an app whose unknown provider leaves an endpoint missing, naming the known ones',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A connection naming a provider Sovrium does not know, and no
      // endpoints to fall back on
      const unknownProvider = driveApp({ provider: 'pennylane' })

      // WHEN / THEN: The app is refused before it starts, naming the provider
      // and the ones that need no endpoints
      await expect(startServerWithSchema(unknownProvider)).rejects.toThrow(
        /provider 'pennylane'[\s\S]*google/
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-004: accepts an unknown provider name as a label when both endpoints are set',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A connection to a provider Sovrium has no preset for (Pennylane),
      // naming both of its endpoints itself
      await startServerWithSchema(
        driveApp({
          provider: 'pennylane',
          authorizationUrl: mockServer.getAuthorizationUrl(),
          tokenUrl: mockServer.getTokenUrl(),
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: An admin starts the authorization
      const response = await request.get('/api/connections/google-drive/authorize', {
        maxRedirects: 0,
      })

      // THEN: The app started, and the flow uses the connection's own endpoint
      expect(response.status()).toBe(302)
      expect(response.headers()['location'] ?? '').toContain(mockServer.getAuthorizationUrl())
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-REGRESSION: a known provider needs no endpoints, and an unknown one is refused',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      await test.step('APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-003: Refuse an unknown provider', async () => {
        await expect(startServerWithSchema(driveApp({ provider: 'pennylane' }))).rejects.toThrow(
          /provider 'pennylane'/
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-001: Use Google endpoint', async () => {
        await startServerWithSchema(driveApp())
        await createAuthenticatedAdmin()
        const response = await request.get('/api/connections/google-drive/authorize', {
          maxRedirects: 0,
        })
        expect(response.headers()['location'] ?? '').toContain(
          'https://accounts.google.com/o/oauth2/v2/auth'
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-002: Let an explicit endpoint win', async () => {
        await startServerWithSchema(
          driveApp({ authorizationUrl: mockServer.getAuthorizationUrl() })
        )
        await createAuthenticatedAdmin()
        const response = await request.get('/api/connections/google-drive/authorize', {
          maxRedirects: 0,
        })
        expect(response.headers()['location'] ?? '').toContain(mockServer.getAuthorizationUrl())
      })

      await test.step('APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-004: Accept an unknown provider as a label', async () => {
        await startServerWithSchema(
          driveApp({
            provider: 'pennylane',
            authorizationUrl: mockServer.getAuthorizationUrl(),
            tokenUrl: mockServer.getTokenUrl(),
          })
        )
        await createAuthenticatedAdmin()
        const response = await request.get('/api/connections/google-drive/authorize', {
          maxRedirects: 0,
        })
        expect(response.headers()['location'] ?? '').toContain(mockServer.getAuthorizationUrl())
      })
    }
  )
})
