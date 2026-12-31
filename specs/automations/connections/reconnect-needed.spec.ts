/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the reconnect-needed connection status
 *
 * Source: docs/user-stories/as-developer/automations/connections/reconnect-needed.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-RECONNECT-NEEDED
 * Decision: DEC-158
 *
 * The token is obtained through the real authorization flow, from a mock token
 * endpoint told to answer the way LinkedIn does — a long-lived access token and
 * NO refresh token — rather than written into the database, so the status is
 * derived from a row the callback actually stored.
 *
 * Each authorization is a FIRST one: the user's rows are cleared before it.
 * The test-mode seeder stores a placeholder token, refresh token included, for
 * every user it creates, and a re-authorization rightly keeps a refresh token
 * the provider does not send again — so without the clearing, the placeholder's
 * refresh token would survive and hide the LinkedIn shape under test.
 */

const DAY_SECONDS = 24 * 60 * 60

/** A LinkedIn posting connection each member authorizes for themselves. */
const linkedinApp = (mock: {
  getAuthorizationUrl: () => string
  getTokenUrl: () => string
  getApiUrl: (path: string) => string
}): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'linkedin',
      type: 'oauth2',
      baseUrl: mock.getApiUrl(''),
      props: {
        clientId: 'atelier-linkedin-client',
        clientSecret: 'atelier-linkedin-secret',
        authorizationUrl: mock.getAuthorizationUrl(),
        tokenUrl: mock.getTokenUrl(),
        scopes: ['openid', 'w_member_social'],
        scope: 'user',
      },
    },
  ],
  automations: [
    {
      name: 'share-post',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'publish',
          type: 'http',
          operator: 'post',
          props: {
            url: mock.getApiUrl('v2/ugcPosts'),
            connection: 'linkedin',
            body: { text: 'Nouvelle collection automne' },
          },
        },
      ],
    },
  ],
})

/** Authorize the signed-in caller on a connection for the first time, through the real flow. */
async function authorize(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  userId: string,
  connection: string
): Promise<void> {
  await executeQuery('DELETE FROM system.connection_tokens WHERE user_id = $1', [userId])
  const authorizeResponse = await request.get(`/api/connections/${connection}/authorize`, {
    maxRedirects: 0,
  })
  expect(authorizeResponse.status()).toBe(302)
  const state = new URL(authorizeResponse.headers()['location'] ?? '').searchParams.get('state')
  const callback = await request.get(
    `/api/connections/${connection}/callback?code=test-auth-code&state=${encodeURIComponent(state ?? '')}`,
    { maxRedirects: 0 }
  )
  expect(callback.status()).toBeLessThan(400)
}

/** The caller's own status for a connection. */
async function callerStatus(request: APIRequestContext, connection: string): Promise<string> {
  const response = await request.get(`/api/connections/${connection}/status`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly status: string }).status
}

test.describe('US-AUTOMATIONS-CONNECTIONS-RECONNECT-NEEDED: Warn Before a Token Nothing Can Renew Stops Working', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-001: should report reconnect-needed for a token with no refresh token expiring within 7 days',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: LinkedIn answers the code exchange with a token valid 3 more
      // days and no refresh token, and a member has authorized
      await mockServer.seedTokenLifetime({ expiresIn: 3 * DAY_SECONDS, refreshToken: false })
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id, 'linkedin')

      // WHEN: The member reads their connection status
      const status = await callerStatus(request, 'linkedin')

      // THEN: It says the connection needs reconnecting, before it lapses
      expect(status).toBe('reconnect-needed')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-002: should report connected for the same token when it is 30 days from its expiry',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: The same LinkedIn token with no refresh token, 30 days from its
      // end
      await mockServer.seedTokenLifetime({ expiresIn: 30 * DAY_SECONDS, refreshToken: false })
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id, 'linkedin')

      // WHEN: The member reads their connection status
      const status = await callerStatus(request, 'linkedin')

      // THEN: Weeks ahead of the end there is nothing to warn about
      expect(status).toBe('connected')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-003: should keep reporting expired for an expired token that carries a refresh token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A provider that does return a refresh token, and a member whose
      // access token has since expired
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id, 'linkedin')
      await executeQuery(
        `UPDATE system.connection_tokens SET expires_at = now() - interval '1 hour'
          WHERE user_id = $1`,
        [user.id]
      )

      // WHEN: The member reads their connection status
      const status = await callerStatus(request, 'linkedin')

      // THEN: It is the routine, self-healing `expired`, not a call to action
      expect(status).toBe('expired')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-004: should report reconnect-needed and offer reconnect in the console connection list',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An operator authorized LinkedIn, whose token has 3 days left
      // and no refresh token
      await mockServer.seedTokenLifetime({ expiresIn: 3 * DAY_SECONDS, refreshToken: false })
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedAdmin()
      await authorize(request, executeQuery, user.id, 'linkedin')

      // WHEN: The operator lists the connections in the console
      const response = await request.get('/api/admin/connections')
      expect(response.status()).toBe(200)
      const { connections } = (await response.json()) as {
        readonly connections: readonly {
          readonly name: string
          readonly status: string
          readonly rowAction: string
        }[]
      }

      // THEN: The row says it needs reconnecting and offers to do so
      const linkedin = connections.find((connection) => connection.name === 'linkedin')
      expect(linkedin?.status).toBe('reconnect-needed')
      expect(linkedin?.rowAction).toBe('reconnect')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-005: should fail a step using a lapsed token with no refresh token, naming the connection as needing reconnection and calling nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A member whose LinkedIn token, issued without a refresh token,
      // has lapsed
      await mockServer.seedTokenLifetime({ expiresIn: 3 * DAY_SECONDS, refreshToken: false })
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedUser({ email: 'claire@atelier.example' })
      await authorize(request, executeQuery, user.id, 'linkedin')
      await executeQuery(
        `UPDATE system.connection_tokens SET expires_at = now() - interval '1 hour'
          WHERE user_id = $1`,
        [user.id]
      )

      // WHEN: The member runs the post-sharing automation
      const trigger = await request.post('/api/automations/share-post/trigger')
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

      // THEN: The step failed, telling the member to reconnect LinkedIn, and
      // no post was attempted with the dead token
      const publish = steps.find((step) => step.name === 'publish')
      expect(publish?.status).toBe('failed')
      expect(publish?.error).toMatch(/linkedin[\s\S]*reconnect/i)
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-REGRESSION: a connection whose token cannot be renewed is flagged before it lapses and named when it has',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await mockServer.seedTokenLifetime({ expiresIn: 3 * DAY_SECONDS, refreshToken: false })
      await startServerWithSchema(linkedinApp(mockServer))
      const { user } = await createAuthenticatedAdmin()
      await authorize(request, executeQuery, user.id, 'linkedin')

      await test.step('APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-001: Flag the token before it lapses', async () => {
        expect(await callerStatus(request, 'linkedin')).toBe('reconnect-needed')
      })

      await test.step('APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-004: Offer reconnect in the console', async () => {
        const response = await request.get('/api/admin/connections')
        const { connections } = (await response.json()) as {
          readonly connections: readonly { readonly name: string; readonly rowAction: string }[]
        }
        expect(connections.find((c) => c.name === 'linkedin')?.rowAction).toBe('reconnect')
      })

      await test.step('APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-005: Name the reconnection when a step fails', async () => {
        await executeQuery(
          `UPDATE system.connection_tokens SET expires_at = now() - interval '1 hour'
            WHERE user_id = $1`,
          [user.id]
        )
        const trigger = await request.post('/api/automations/share-post/trigger')
        const { id } = (await trigger.json()) as { readonly id: string }
        const detail = await request.get(`/api/automations/runs/${id}`)
        const { steps } = (await detail.json()) as {
          readonly steps: readonly { readonly name: string; readonly error?: string }[]
        }
        expect(steps.find((step) => step.name === 'publish')?.error).toMatch(/reconnect/i)
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-002: Stay quiet weeks ahead', async () => {
        await mockServer.clear()
        await mockServer.seedTokenLifetime({ expiresIn: 30 * DAY_SECONDS, refreshToken: false })
        await authorize(request, executeQuery, user.id, 'linkedin')
        expect(await callerStatus(request, 'linkedin')).toBe('connected')
      })

      await test.step('APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-003: Keep a renewable token expired', async () => {
        await mockServer.clear()
        await authorize(request, executeQuery, user.id, 'linkedin')
        await executeQuery(
          `UPDATE system.connection_tokens SET expires_at = now() - interval '1 hour'
            WHERE user_id = $1`,
          [user.id]
        )
        expect(await callerStatus(request, 'linkedin')).toBe('expired')
      })
    }
  )
})
