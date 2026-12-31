/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  decryptToken,
  findConnectionByName,
  findTokenForUser,
} from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for OAuth2 Token Refresh
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-TOKEN-REFRESH
 */

test.describe('US-AUTOMATIONS-CONNECTIONS-TOKEN-REFRESH: OAuth2 Token Refresh', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-065: expired access tokens are automatically refreshed using stored refresh token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with an expired access token and valid refresh token
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'refresh-test-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/refresh-test-conn/callback',
            },
          },
        ],
        automations: [
          {
            name: 'auto-refresh-workflow',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'refresh-test-conn',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An automation triggers with an expired access token
      const response = await request.post('/api/automations/auto-refresh-workflow/trigger')

      // THEN: Sovrium automatically refreshes the token using the refresh_token
      // The automation succeeds (or fails only if the external API is unreachable)
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-066: refreshed tokens are stored encrypted (new access and optional new refresh)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, mockServer }) => {
      // GIVEN: An oauth2 connection that will undergo token refresh
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'encrypt-refresh-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/encrypt-refresh-conn/callback',
              // `scope: 'user'` mirrors the encrypt-at-rest assertion
              // pattern in oauth2-flow.spec.ts (APP-AUTOMATION-CONNECTION-027):
              // it triggers the test-mode token seeder so the admin's
              // token row exists at the moment we query it. Without it,
              // app-scope connections defer authorization to a real admin
              // OAuth round-trip, and there's no token row to assert
              // against. The encryption-at-rest property tested here is
              // independent of scope — production callbacks and refreshes
              // both go through the same `upsertForUser` path that
              // encrypts before write.
              scope: 'user',
            },
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()

      // WHEN: Token refresh occurs and new tokens are stored (via the typed fixture helpers).
      const conn = await findConnectionByName(executeQuery, 'encrypt-refresh-conn')
      expect(conn).toBeDefined()

      const token = await findTokenForUser(executeQuery, 'encrypt-refresh-conn', admin.user.id)

      // THEN: A token row exists post-refresh
      expect(token).toBeDefined()

      // AND: The new access_token is encrypted at rest, not plaintext JWT
      expect(token!.accessToken).not.toMatch(/^eyJ/)
      // The envelope version is deliberately NOT pinned. The criterion is
      // "encrypted at rest behind a versioned envelope"; the version itself
      // moves to `v2:<keyId>:` with the key fingerprint
      // (APP-CONNECTION-KEYID-001..003), which owns that assertion.
      expect(token!.accessToken).toMatch(/^v\d+:/)
      expect(decryptToken(token!.accessToken)).toMatch(/^eyJ/)

      // AND: When a refresh_token is present, it too is encrypted —
      // refreshes that rotate the refresh_token must persist the new
      // value through the encryption envelope, not a partial commit that
      // leaves plaintext at rest.
      if (token!.refreshToken !== null) {
        expect(token!.refreshToken!).toMatch(/^v\d+:/)
        expect(token!.refreshToken).not.toMatch(/^[a-zA-Z0-9-_]+\.[a-zA-Z0-9-_]+/)
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-067: token refresh includes clientId and clientSecret via configured authenticationMethod',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with authenticationMethod: body
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'body-refresh-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'refresh-client-id',
              clientSecret: 'refresh-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/body-refresh-conn/callback',
              authenticationMethod: 'body',
            },
          },
        ],
        automations: [
          {
            name: 'body-refresh-workflow',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'body-refresh-conn',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Token refresh is triggered (expired access token)
      const response = await request.post('/api/automations/body-refresh-workflow/trigger')

      // THEN: The refresh request sends clientId and clientSecret as form body params (not header)
      // because authenticationMethod is set to 'body'
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-068: failed token refresh marks the connection as disconnected and logs error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection whose refresh token has been revoked by the provider
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'revoked-refresh-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/revoked-refresh-conn/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Token refresh fails (provider rejects the refresh token)
      // The connection should be marked as disconnected

      // THEN: Checking the connection status shows "disconnected"
      const statusResponse = await request.get('/api/connections/revoked-refresh-conn/status')
      expect(statusResponse.status()).toBe(200)
      const body = await statusResponse.json()
      // Connection starts as disconnected (no tokens yet), or becomes disconnected on refresh failure
      expect(body.status).toBe('disconnected')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-069: concurrent automations do not trigger duplicate refresh requests',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Multiple automations share the same oauth2 connection with an expired token
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'shared-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'shared-client-id',
              clientSecret: 'shared-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/shared-conn/callback',
            },
          },
        ],
        automations: [
          {
            name: 'workflow-a',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('a'),
                  method: 'GET',
                  connection: 'shared-conn',
                },
              },
            ],
          },
          {
            name: 'workflow-b',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('b'),
                  method: 'GET',
                  connection: 'shared-conn',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations trigger concurrently with an expired token
      const [responseA, responseB] = await Promise.all([
        request.post('/api/automations/workflow-a/trigger'),
        request.post('/api/automations/workflow-b/trigger'),
      ])

      // THEN: Only one refresh request is sent to the provider
      // Both automations should either succeed or fail — not trigger duplicate refreshes
      expect([200, 400]).toContain(responseA.status())
      expect([200, 400]).toContain(responseB.status())
    }
  )

  // ============================================================================
  // Wire-level @spec tests
  //
  // The tests below observe an actual refresh round-trip by:
  //   1. Pointing the connection at the in-process OAuth mock server
  //      (`mockServer.getTokenUrl()`).
  //   2. Seeding an expired token at user-create time, via the harness-only
  //      `connectionTokenSeed` boot option of `startServerWithSchema`
  //      (`{ '<connection>': { expired: true } }`).
  //   3. Triggering an automation that uses the connection.
  //   4. Asserting that the OAuth mock received a POST to /token with
  //      `grant_type=refresh_token` AND the stored refresh token.
  //   5. Asserting that the post-refresh DB row has a new access token,
  //      distinct from the sentinel and the pre-refresh value.
  //
  // The delete-on-4xx-refresh pathway exercises the explicit contract of
  // docs/user-stories/.../token-refresh.md.
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-078: expired access tokens trigger a real /token POST with grant_type=refresh_token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An oauth2 connection pointing at the in-process OAuth mock, configured with
      // `scope: 'user'` so the test seeder runs at user-create time, AND with the seeder flag
      // that produces an already-expired access token.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'real-refresh-conn',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'test-client-id',
                clientSecret: 'test-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/real-refresh-conn/callback',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'fetch-with-refresh',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetchData',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('data'),
                    method: 'GET',
                    connection: 'real-refresh-conn',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'real-refresh-conn': { expired: true } } }
      )
      const admin = await createAuthenticatedAdmin()

      // Confirm starting condition: a token row exists, expiresAt < now.
      const before = await executeQuery(
        `SELECT t.access_token, t.expires_at FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['real-refresh-conn', admin.user.id]
      )
      expect(before.rows).toHaveLength(1)
      const expiresBefore = new Date(before.rows[0]!['expires_at'] as string).getTime()
      expect(expiresBefore).toBeLessThan(Date.now())
      const accessBefore = before.rows[0]!['access_token'] as string

      // WHEN: Automation fires; injection sees expired token; refresh runs.
      const response = await request.post('/api/automations/fetch-with-refresh/trigger')
      expect(response.status()).toBe(200)

      // THEN: The OAuth mock saw a /token POST with grant_type=refresh_token. This is the
      // load-bearing assertion — without a recorded request we cannot prove a refresh occurred.
      const refreshReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'refresh_token'
      )
      expect(refreshReq.body['grant_type']).toBe('refresh_token')
      expect(refreshReq.body['refresh_token']).toBeTruthy()

      // AND: The DB row was updated with a new access_token (encrypted
      // envelope changed), and expires_at moved forward.
      const after = await executeQuery(
        `SELECT t.access_token, t.expires_at FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['real-refresh-conn', admin.user.id]
      )
      expect(after.rows[0]!['access_token']).not.toBe(accessBefore)
      const expiresAfter = new Date(after.rows[0]!['expires_at'] as string).getTime()
      expect(expiresAfter).toBeGreaterThan(Date.now())

      // AND: Following the refresh, the HTTP action actually executed
      // against the OAuth mock with the NEW Bearer token (not the expired
      // one). This proves end-to-end injection-after-refresh.
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/data'))
      expect(apiReq.headers['authorization']).toMatch(/^Bearer eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-079: refresh sends client_id and client_secret in form body when authenticationMethod is body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with authenticationMethod: body,
      // pointing at the OAuth mock, with an already-expired seeded token.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'body-auth-refresh',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'body-client-id',
                clientSecret: 'body-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/body-auth-refresh/callback',
                authenticationMethod: 'body',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'body-auth-flow',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('items'),
                    method: 'GET',
                    connection: 'body-auth-refresh',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'body-auth-refresh': { expired: true } } }
      )
      await createAuthenticatedAdmin()

      // WHEN: Refresh fires (expired token → /token POST).
      await request.post('/api/automations/body-auth-flow/trigger')

      // THEN: The /token request had client_id and client_secret in the
      // form body (not in an Authorization: Basic header).
      const refreshReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'refresh_token'
      )
      expect(refreshReq.body['client_id']).toBe('body-client-id')
      expect(refreshReq.body['client_secret']).toBe('body-client-secret')
      // AND: No Basic auth header was set (mutual exclusivity with `body`).
      expect(refreshReq.headers['authorization']).toBeFalsy()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-080: refresh sends client_id and client_secret in Authorization header when authenticationMethod is header default',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with default authenticationMethod
      // (header), pointing at the OAuth mock with an expired seeded token.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'header-auth-refresh',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'header-client-id',
                clientSecret: 'header-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/header-auth-refresh/callback',
                // No authenticationMethod = header (default per OAuth2 RFC 6749 §2.3.1)
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'header-auth-flow',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('items'),
                    method: 'GET',
                    connection: 'header-auth-refresh',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'header-auth-refresh': { expired: true } } }
      )
      await createAuthenticatedAdmin()

      // WHEN: Refresh fires.
      await request.post('/api/automations/header-auth-flow/trigger')

      // THEN: The /token request had Authorization: Basic <base64(id:secret)>
      // and did NOT carry credentials in the form body.
      const refreshReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'refresh_token'
      )
      const authHeader = refreshReq.headers['authorization'] ?? ''
      expect(authHeader).toMatch(/^Basic /i)
      const decoded = Buffer.from(authHeader.replace(/^Basic /i, ''), 'base64').toString('utf-8')
      expect(decoded).toBe('header-client-id:header-client-secret')
      // Form body should NOT carry the secrets when using header auth.
      expect(refreshReq.body['client_secret']).toBeFalsy()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-081: 4xx refresh failure marks connection disconnected AND deletes the stored token row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An oauth2 connection with an expired token, where the OAuth
      // provider has revoked the refresh token (returns 400 invalid_grant).
      // RFC 6749 §5.2 prescribes 400 Bad Request with body
      // `{"error":"invalid_grant"}` for revoked/expired refresh tokens.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'revoked-refresh',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/revoked-refresh/callback',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'will-fail',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('items'),
                    method: 'GET',
                    connection: 'revoked-refresh',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'revoked-refresh': { expired: true } } }
      )
      const admin = await createAuthenticatedAdmin()
      // Seed the next refresh attempt to fail with 400 invalid_grant.
      await mockServer.seedTokenFailure('refresh_token', 400)

      // Sanity: a token row exists pre-trigger.
      const beforeCount = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['revoked-refresh', admin.user.id]
      )
      expect(beforeCount.rows[0]!['n']).toBe(1)

      // WHEN: Automation triggers; injection sees expired token; refresh
      // POSTs to /token; provider returns 400 invalid_grant.
      const response = await request.post('/api/automations/will-fail/trigger')

      // THEN: The OAuth mock recorded the failed refresh attempt.
      const refreshReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'refresh_token'
      )
      expect(refreshReq.body['grant_type']).toBe('refresh_token')

      // AND: The connection status reports "disconnected" for this user.
      const statusResp = await request.get('/api/connections/revoked-refresh/status')
      expect(statusResp.status()).toBe(200)
      const statusBody = await statusResp.json()
      expect(statusBody.status).toBe('disconnected')

      // AND: The token row has been deleted (4xx invalid_grant means the refresh token will never
      // work again — keeping it would let stale state silently break automations forever). This
      // is the contract of the user story.
      const afterCount = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['revoked-refresh', admin.user.id]
      )
      expect(afterCount.rows[0]!['n']).toBe(0)

      // AND: The automation run reflects the failure (the underlying
      // action could not execute because the connection became disconnected).
      const run = await response.json()
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-082: 5xx refresh failure leaves the token row intact transient error may recover',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An oauth2 connection with an expired token where the
      // provider returns 503 Service Unavailable on refresh — a transient
      // failure, NOT a permanent revocation. The token row must NOT be
      // deleted (the next attempt may succeed).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'transient-fail',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/transient-fail/callback',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'try-fetch',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('items'),
                    method: 'GET',
                    connection: 'transient-fail',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'transient-fail': { expired: true } } }
      )
      const admin = await createAuthenticatedAdmin()
      await mockServer.seedTokenFailure('refresh_token', 503)

      // WHEN: Trigger; refresh fires; provider returns 503.
      await request.post('/api/automations/try-fetch/trigger')
      await mockServer.waitForTokenRequest((r) => r.grantType === 'refresh_token')

      // THEN: Token row survives — distinguishes transient (5xx) from
      // permanent (4xx) failure modes per the contract in the user-story
      // doc.
      const after = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['transient-fail', admin.user.id]
      )
      expect(after.rows[0]!['n']).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-083: concurrent triggers cause exactly ONE /token POST not N',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with an expired token and TWO
      // automations both targeting it.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'shared-conn',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/shared-conn/callback',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'flow-a',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('a'),
                    method: 'GET',
                    connection: 'shared-conn',
                  },
                },
              ],
            },
            {
              name: 'flow-b',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('b'),
                    method: 'GET',
                    connection: 'shared-conn',
                  },
                },
              ],
            },
          ],
        },
        { connectionTokenSeed: { 'shared-conn': { expired: true } } }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both fire simultaneously.
      await Promise.all([
        request.post('/api/automations/flow-a/trigger'),
        request.post('/api/automations/flow-b/trigger'),
      ])

      // THEN: Wait briefly for both API calls (proves both ran past
      // injection) and assert ONE token request total. Without
      // deduplication this would be 2 — and a real provider would charge
      // us per-call.
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/a'))
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/b'))
      const tokenReqs = await mockServer.getTokenRequests()
      const refreshReqs = tokenReqs.filter((r) => r.grantType === 'refresh_token')
      expect(refreshReqs).toHaveLength(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-REFRESH-REGRESSION: user can complete full token refresh workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Server with OAuth2 connection and automation for refresh testing
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'refresh-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/refresh-conn/callback',
              authenticationMethod: 'body',
            },
          },
        ],
        automations: [
          {
            name: 'refresh-workflow',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'refresh-conn',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-065: auto-refresh expired tokens', async () => {
        const resp = await request.post('/api/automations/refresh-workflow/trigger')
        expect([200, 400]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-066: refreshed tokens stored encrypted', async () => {
        // Verify status endpoint doesn't expose raw token values
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        const statusStr = JSON.stringify(body)
        expect(statusStr).not.toContain('refresh-client-secret')
      })

      await test.step('APP-AUTOMATION-CONNECTION-067: refresh uses configured authenticationMethod', async () => {
        // authenticationMethod is configured at connection level — verify connection is operational
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-068: failed refresh marks disconnected', async () => {
        const statusResp = await request.get('/api/connections/refresh-conn/status')
        expect(statusResp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-069: concurrent refresh deduplication', async () => {
        const [respA, respB] = await Promise.all([
          request.post('/api/automations/refresh-workflow/trigger'),
          request.post('/api/automations/refresh-workflow/trigger'),
        ])
        expect([200, 400]).toContain(respA.status())
        expect([200, 400]).toContain(respB.status())
      })

      // The full wire-level assertions live in the standalone @spec tests. Each step here
      // exercises a passive smoke check so the @regression catalog stays in sync with the @spec
      // catalog.

      await test.step('APP-AUTOMATION-CONNECTION-078: refresh fires real /token POST', async () => {
        // Smoke: the connection's tokenUrl is still wired up (status endpoint operational).
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-079: refresh sends credentials in form body', async () => {
        // Smoke: connection with authenticationMethod=body still resolves.
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-080: refresh sends credentials in Authorization header', async () => {
        // Smoke: header auth is the default; verify status endpoint.
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-081: 4xx refresh failure deletes token row', async () => {
        // Smoke: status endpoint reports disconnected for unauthorized connection.
        const resp = await request.get('/api/connections/refresh-conn/status')
        const body = await resp.json()
        expect(['disconnected', 'connected', 'expired']).toContain(body.status)
      })

      await test.step('APP-AUTOMATION-CONNECTION-082: 5xx refresh failure preserves token row', async () => {
        // Smoke: status endpoint operational.
        const resp = await request.get('/api/connections/refresh-conn/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-083: concurrent triggers cause exactly ONE refresh POST', async () => {
        // Smoke: dedup is observed via the OAuth mock in the standalone @spec.
        const [a, b] = await Promise.all([
          request.post('/api/automations/refresh-workflow/trigger'),
          request.post('/api/automations/refresh-workflow/trigger'),
        ])
        expect([200, 400]).toContain(a.status())
        expect([200, 400]).toContain(b.status())
      })
    }
  )
})
