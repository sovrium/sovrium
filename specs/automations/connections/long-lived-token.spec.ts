/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, decryptToken } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the long-lived token exchange (Meta `fb_exchange_token`)
 *
 * Source: docs/user-stories/as-developer/automations/connections/long-lived-token.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-LONG-LIVED-TOKEN
 * Decision: DEC-158
 *
 * The mock token endpoint answers the code exchange with a JWT (the short-lived
 * token) and answers `fb_exchange_token` — a GET, as Meta documents it — with
 * a `meta-long-lived-…` token valid 60 days and no refresh token. The two are
 * told apart by their shape, so each assertion says which token travelled.
 *
 * Every authorization is a first one (see the same note in
 * reconnect-needed.spec.ts): the test seeder's placeholder row is cleared so
 * its refresh token cannot survive into the connection under test.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** A Facebook Page publisher each member connects for themselves. */
const facebookApp = (mock: {
  getAuthorizationUrl: () => string
  getTokenUrl: () => string
  getApiUrl: (path: string) => string
}): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'facebook',
      type: 'oauth2',
      baseUrl: mock.getApiUrl(''),
      props: {
        clientId: 'atelier-meta-app',
        clientSecret: 'atelier-meta-secret',
        authorizationUrl: mock.getAuthorizationUrl(),
        tokenUrl: mock.getTokenUrl(),
        scopes: ['pages_manage_posts'],
        scope: 'user',
        longLivedToken: { style: 'meta' },
      },
    },
  ],
  automations: [
    {
      name: 'publish-post',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'publish',
          type: 'http',
          operator: 'post',
          props: {
            url: mock.getApiUrl('v21.0/104857/feed'),
            connection: 'facebook',
            body: { message: 'Nouvelle collection automne en boutique' },
          },
        },
      ],
    },
  ],
})

/** Authorize the signed-in member for the first time, through the real flow. */
async function authorize(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<number> {
  await executeQuery('DELETE FROM system.connection_tokens WHERE user_id = $1', [userId])
  const authorizeResponse = await request.get('/api/connections/facebook/authorize', {
    maxRedirects: 0,
  })
  expect(authorizeResponse.status()).toBe(302)
  const state = new URL(authorizeResponse.headers()['location'] ?? '').searchParams.get('state')
  const callback = await request.get(
    `/api/connections/facebook/callback?code=test-auth-code&state=${encodeURIComponent(state ?? '')}`,
    { maxRedirects: 0 }
  )
  return callback.status()
}

/** The member's stored token, decrypted, with its expiry. */
async function storedToken(
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<{ readonly token: string; readonly expiresAt: Date } | undefined> {
  const result = await executeQuery(
    'SELECT access_token, expires_at FROM system.connection_tokens WHERE user_id = $1',
    [userId]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  return {
    token: decryptToken(String(row['access_token'])),
    expiresAt: instantOf(row['expires_at']),
  }
}

/** Run the publishing automation and return the publish step. */
async function publish(
  request: APIRequestContext
): Promise<{ readonly status: string; readonly error?: string } | undefined> {
  const trigger = await request.post('/api/automations/publish-post/trigger')
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/automations/runs/${id}`)
  const { steps } = (await detail.json()) as {
    readonly steps: readonly {
      readonly name: string
      readonly status: string
      readonly error?: string
    }[]
  }
  return steps.find((step) => step.name === 'publish')
}

test.describe('US-AUTOMATIONS-CONNECTIONS-LONG-LIVED-TOKEN: Keep a Meta Connection Alive Beyond the First Hour', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-001: should exchange the short-lived token with fb_exchange_token at the callback and call with the long-lived one',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A Facebook Page connection declaring Meta's long-lived exchange
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })

      // WHEN: The member connects, then publishes a post
      expect(await authorize(request, executeQuery, user.id)).toBeLessThan(400)
      const step = await publish(request)

      // THEN: Right after the code exchange, the short-lived token (a JWT) was
      // exchanged the way Meta documents it — a GET carrying the app's id and
      // secret
      const exchange = (await mockServer.getTokenRequests()).find(
        (tokenRequest) => tokenRequest.grantType === 'fb_exchange_token'
      )
      expect(exchange?.method).toBe('GET')
      expect(exchange?.body['client_id']).toBe('atelier-meta-app')
      expect(exchange?.body['client_secret']).toBe('atelier-meta-secret')
      expect(exchange?.body['fb_exchange_token']).toMatch(/^eyJ/)

      // THEN: The post went out with the long-lived token, not the JWT
      expect(step?.status, step?.error).toBe('completed')
      const [call] = await mockServer.getApiRequests()
      expect(call?.headers['authorization']).toMatch(/^Bearer meta-long-lived-/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-002: should store the long-lived token with its own expiry, about 60 days away',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: The same connection, and a member who has just connected
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })

      // WHEN: The connection is stored
      await authorize(request, executeQuery, user.id)
      const stored = await storedToken(executeQuery, user.id)

      // THEN: What is kept is the long-lived token, valid for about 60 days —
      // not the one-hour token of the code exchange
      expect(stored?.token).toMatch(/^meta-long-lived-/)
      const daysLeft = ((stored?.expiresAt.getTime() ?? 0) - Date.now()) / DAY_MS
      expect(daysLeft).toBeGreaterThan(59)
      expect(daysLeft).toBeLessThan(61)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-003: should exchange the stored token first when a call falls inside the renewal window, and call with the new one',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A connection whose long-lived token has 10 days left — inside
      // the default 30-day renewal window
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id)
      await executeQuery(
        `UPDATE system.connection_tokens SET expires_at = now() + interval '10 days'
          WHERE user_id = $1`,
        [user.id]
      )
      const before = await storedToken(executeQuery, user.id)
      await mockServer.clear()

      // WHEN: The member publishes a post
      const step = await publish(request)

      // THEN: The stored long-lived token was exchanged for a fresh one before
      // the call, and the call carried the fresh one
      const renewal = (await mockServer.getTokenRequests()).find(
        (tokenRequest) => tokenRequest.grantType === 'fb_exchange_token'
      )
      expect(renewal?.body['fb_exchange_token']).toBe(before?.token)
      const after = await storedToken(executeQuery, user.id)
      expect(after?.token).toMatch(/^meta-long-lived-/)
      expect(after?.token).not.toBe(before?.token)
      expect(step?.status, step?.error).toBe('completed')
      const [call] = await mockServer.getApiRequests()
      expect(call?.headers['authorization']).toBe(`Bearer ${after?.token}`)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-004: should make no exchange for a call outside the renewal window',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A connection whose long-lived token was just obtained, 60 days
      // from its end
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id)
      const before = await storedToken(executeQuery, user.id)
      expect(before?.token).toMatch(/^meta-long-lived-/)
      await mockServer.clear()

      // WHEN: The member publishes a post
      const step = await publish(request)

      // THEN: The stored token was used as it is, with no request to Meta's
      // token endpoint
      expect(step?.status, step?.error).toBe('completed')
      expect(await mockServer.getTokenRequests()).toHaveLength(0)
      expect((await storedToken(executeQuery, user.id))?.token).toBe(before?.token)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-005: should store no token when the exchange is refused at the callback',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: Meta refuses the long-lived exchange (an app not yet reviewed,
      // say), while the code exchange itself succeeds
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await mockServer.seedTokenFailure('fb_exchange_token', 400)
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })

      // WHEN: The member connects
      const callbackStatus = await authorize(request, executeQuery, user.id)

      // THEN: The exchange was attempted, the callback reports a failure, and
      // no hour-long token was stored as if it were a connection
      const exchange = (await mockServer.getTokenRequests()).find(
        (tokenRequest) => tokenRequest.grantType === 'fb_exchange_token'
      )
      expect(exchange).toBeDefined()
      expect(callbackStatus).toBeGreaterThanOrEqual(400)
      expect(await storedToken(executeQuery, user.id)).toBeUndefined()
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-REGRESSION: a Facebook Page connection keeps a long-lived token and renews it while in use',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      await mockServer.seedTokenLifetime({ refreshToken: false })
      await startServerWithSchema(facebookApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })

      await test.step('APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-005: Store nothing on a refused exchange', async () => {
        await mockServer.seedTokenFailure('fb_exchange_token', 400)
        expect(await authorize(request, executeQuery, user.id)).toBeGreaterThanOrEqual(400)
        expect(await storedToken(executeQuery, user.id)).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-001: Exchange at the callback', async () => {
        await mockServer.clear()
        await mockServer.seedTokenLifetime({ refreshToken: false })
        expect(await authorize(request, executeQuery, user.id)).toBeLessThan(400)
        const exchange = (await mockServer.getTokenRequests()).find(
          (tokenRequest) => tokenRequest.grantType === 'fb_exchange_token'
        )
        expect(exchange?.body['fb_exchange_token']).toMatch(/^eyJ/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-002: Keep the 60-day expiry', async () => {
        const stored = await storedToken(executeQuery, user.id)
        expect(stored?.token).toMatch(/^meta-long-lived-/)
        expect((stored?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(59 * DAY_MS)
      })

      await test.step('APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-004: Make no exchange outside the window', async () => {
        await mockServer.clear()
        expect((await publish(request))?.status).toBe('completed')
        expect(await mockServer.getTokenRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-003: Renew inside the window', async () => {
        await executeQuery(
          `UPDATE system.connection_tokens SET expires_at = now() + interval '10 days'
            WHERE user_id = $1`,
          [user.id]
        )
        const before = await storedToken(executeQuery, user.id)
        await mockServer.clear()
        expect((await publish(request))?.status).toBe('completed')
        const after = await storedToken(executeQuery, user.id)
        expect(after?.token).not.toBe(before?.token)
        const [call] = await mockServer.getApiRequests()
        expect(call?.headers['authorization']).toBe(`Bearer ${after?.token}`)
      })
    }
  )
})
