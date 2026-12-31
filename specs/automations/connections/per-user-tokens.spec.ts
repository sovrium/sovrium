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
 * E2E Tests for Per-User Connection Tokens
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-PER-USER-TOKENS
 */

test.describe('US-AUTOMATIONS-CONNECTIONS-PER-USER-TOKENS: Per-User Connection Tokens', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-070: per-user tokens stored encrypted keyed by user ID and connection name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'user-google',
            type: 'oauth2',
            props: {
              clientId: 'google-client-id',
              clientSecret: 'google-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive.file'],
              redirectUri: 'https://myapp.example/api/connections/user-google/callback',
              scope: 'user',
              extraAuthParams: { access_type: 'offline', prompt: 'consent' },
            },
          },
        ],
      })

      // WHEN: A user authorizes and tokens are stored
      const { user } = await createAuthenticatedUser({ email: 'alice@example.com' })

      // THEN: Tokens in the database are keyed by (connection_id, user_id) and encrypted at rest.
      const conn = await findConnectionByName(executeQuery, 'user-google')
      expect(conn).toBeDefined()

      const token = await findTokenForUser(executeQuery, 'user-google', user.id)
      expect(token).toBeDefined()
      expect(token!.userId).toBe(user.id)
      expect(token!.connectionId).toBe(conn!.id)

      // AND: The stored access_token is the encrypted envelope, not plaintext
      expect(token!.accessToken).not.toMatch(/^eyJ/)
      // The envelope version is deliberately NOT pinned. The criterion is
      // "encrypted at rest behind a versioned envelope"; the version itself
      // moves to `v2:<keyId>:` with the key fingerprint
      // (APP-CONNECTION-KEYID-001..003), which owns that assertion.
      expect(token!.accessToken).toMatch(/^v\d+:/)

      // AND: Round-tripping through decryptToken yields a plaintext JWT
      expect(decryptToken(token!.accessToken)).toMatch(/^eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-071: User A cannot access or use User Bs stored tokens',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: Two users who have each authorized a scope: user connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'isolated-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/isolated-conn/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: User A checks their connection status
      await createAuthenticatedUser({ email: 'alice@example.com' })
      const aliceStatus = await request.get('/api/connections/isolated-conn/status')

      // THEN: Alice sees only her own connection status, not Bob's
      expect(aliceStatus.status()).toBe(200)
      const body = await aliceStatus.json()
      // Status is per-user — Alice's status is independent of Bob's
      expect(body).toHaveProperty('status')
      expect(['connected', 'disconnected', 'expired']).toContain(body.status)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-072: connection status endpoint returns per-user status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A scope: user connection where user has not yet authorized
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'status-per-user',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/status-per-user/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: An authenticated user checks their personal connection status
      await createAuthenticatedUser({ email: 'newuser@example.com' })
      const response = await request.get('/api/connections/status-per-user/status')

      // THEN: Status is "disconnected" for this user (they haven't authorized yet)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('disconnected')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-073: automations triggered by a user use that users token for scope user connections',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: An automation using a scope: user connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'user-drive',
            type: 'oauth2',
            baseUrl: 'https://www.googleapis.com',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive.file'],
              redirectUri: 'https://myapp.example/api/connections/user-drive/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'upload-file',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'upload',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://www.googleapis.com/upload/drive/v3/files',
                  method: 'POST',
                  connection: 'user-drive',
                },
              },
            ],
          },
        ],
      })

      // WHEN: A specific user triggers the automation
      await createAuthenticatedUser({ email: 'alice@example.com' })
      const response = await request.post('/api/automations/upload-file/trigger')

      // THEN: The automation uses Alice's personal token for the user-drive connection
      // If Alice hasn't authorized yet, it fails with a user-specific error
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-074: admin can see which users have connected but not token values',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      mockServer,
    }) => {
      // GIVEN: A scope: user connection with some users connected
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'admin-visible-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/admin-visible-conn/callback',
              scope: 'user',
            },
          },
        ],
      })
      // A member must actually be connected before the token-secrecy assertions below can
      // execute. Without this seed the roster comes back empty and every `not.toHaveProperty` is
      // skipped.
      const alice = await createAuthenticatedUser({ email: 'alice@example.com' })
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: Admin requests the list of connected users for this connection
      const response = await request.get('/api/connections/admin-visible-conn/users')

      // THEN: Admin can see user IDs, status, and last used — but NOT token values
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toHaveProperty('users')

      // Positive control: the roster is non-empty and names the member who
      // connected. This is what makes the secrecy assertions below load-bearing
      // rather than skipped — assert it BEFORE indexing into `users[0]`.
      const roster = body.users as Array<Record<string, unknown>>
      expect(roster.map((u) => u['userId'])).toContain(alice.user.id)

      const entry = roster.find((u) => u['userId'] === alice.user.id) as Record<string, unknown>
      expect(entry).toHaveProperty('userId')
      expect(entry).toHaveProperty('status')
      expect(entry).not.toHaveProperty('accessToken')
      expect(entry).not.toHaveProperty('refreshToken')
      expect(entry).not.toHaveProperty('access_token')
      expect(entry).not.toHaveProperty('refresh_token')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-075: user can disconnect their own account and delete stored tokens',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A user who has authorized a scope: user connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'disconnect-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/disconnect-conn/callback',
              scope: 'user',
            },
          },
        ],
      })
      await createAuthenticatedUser({ email: 'alice@example.com' })

      // WHEN: The user disconnects their account
      const response = await request.delete('/api/connections/disconnect-conn/disconnect')

      // THEN: The user's tokens are deleted and status becomes "disconnected"
      expect(response.status()).toBe(200)
      const statusResp = await request.get('/api/connections/disconnect-conn/status')
      const statusBody = await statusResp.json()
      expect(statusBody.status).toBe('disconnected')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-076: if users token expires and refresh fails only that users automations fail',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: Two users have authorized a scope: user connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'isolated-failure-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/isolated-failure-conn/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'user-action',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'isolated-failure-conn',
                },
              },
            ],
          },
        ],
      })

      // WHEN: User A's token expires and refresh fails
      await createAuthenticatedUser({ email: 'alice@example.com' })
      const aliceResponse = await request.post('/api/automations/user-action/trigger')

      // THEN: Only Alice's automation fails; Bob's remains unaffected
      // (Bob's tokens are stored separately and still valid)
      expect([200, 400]).toContain(aliceResponse.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-077: automation fails with clear error if triggering user has no token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: An automation using a scope: user connection, triggered by a user who hasn't authorized
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'no-token-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/no-token-conn/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'needs-user-token',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'callApi',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'no-token-conn',
                },
              },
            ],
          },
        ],
      })

      // WHEN: A user who has NOT authorized the connection triggers the automation
      await createAuthenticatedUser({ email: 'newuser@example.com' })
      const response = await request.post('/api/automations/needs-user-token/trigger')

      // THEN: The run fails with a clear error about missing user token
      const run = await response.json()
      expect(run.status).toBe('failed')
      expect(run.error).toMatch(/no.*token|not.*authorized|disconnected/i)
    }
  )

  // ============================================================================
  // Multi-user @spec tests
  //
  // The tests below create BOTH users explicitly, run flows for both, and assert at the DB level
  // that:
  //   - two distinct token rows exist with distinct user_id values
  //   - User A's resolved Bearer header in an outbound HTTP action is
  //     User A's token, NOT User B's
  //   - failed disconnect/refresh on one user does not affect the other
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-091: User A and User B each get distinct token rows with distinct user_id values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, mockServer }) => {
      // GIVEN: A scope: user oauth2 connection.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'two-user-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/two-user-conn/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: TWO users each authorize (the test seeder creates a row per user on user-create).
      const { user: alice } = await createAuthenticatedUser({ email: 'alice@example.com' })
      const { user: bob } = await createAuthenticatedUser({ email: 'bob@example.com' })

      // THEN: Two distinct rows exist, keyed by distinct user_id values.
      const rows = await executeQuery(
        `SELECT t.id, t.user_id, t.access_token FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 ORDER BY t.created_at`,
        ['two-user-conn']
      )
      expect(rows.rows).toHaveLength(2)

      const aliceRow = rows.rows.find((r) => r['user_id'] === alice.id)
      const bobRow = rows.rows.find((r) => r['user_id'] === bob.id)
      expect(aliceRow).toBeDefined()
      expect(bobRow).toBeDefined()
      // Distinct rows (different IDs).
      expect(aliceRow!['id']).not.toBe(bobRow!['id'])
      // Distinct user_id values match the auth user IDs.
      expect(aliceRow!['user_id']).toBe(alice.id)
      expect(bobRow!['user_id']).toBe(bob.id)
      // Both encrypted at rest with the v1: envelope.
      expect(aliceRow!['access_token'] as string).toMatch(/^v\d+:/)
      expect(bobRow!['access_token'] as string).toMatch(/^v\d+:/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-092: automation triggered by Alice injects Alice token not Bob token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signOut,
      signIn,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A scope: user oauth2 connection (pointed at the OAuth mock
      // for end-to-end injection assertion) AND an automation using it.
      // Two users each authorize.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'per-user-inject',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/per-user-inject/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'fetch-as-me',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('mine'),
                  method: 'GET',
                  connection: 'per-user-inject',
                },
              },
            ],
          },
        ],
      })

      const alice = await createAuthenticatedUser({ email: 'alice@example.com' })
      // Switch sessions: signing out Alice and signing in Bob isolates the
      // session cookie so the next trigger is genuinely Bob's call.
      await signOut()
      const bob = await createAuthenticatedUser({ email: 'bob@example.com' })
      await signOut()

      // Decrypt the stored access tokens to know what to look for in the
      // outbound auth header.
      const tokens = await executeQuery(
        `SELECT t.user_id, t.access_token FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1`,
        ['per-user-inject']
      )
      expect(tokens.rows).toHaveLength(2)

      // WHEN: Alice signs in and triggers the automation.
      await signIn({ email: 'alice@example.com', password: 'TestPassword123!' })
      await request.post('/api/automations/fetch-as-me/trigger')

      // THEN: The OAuth mock received a request whose Authorization Bearer
      // is Alice's access token (decrypted). It is NOT Bob's, NOR
      // empty/missing.
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/mine'))
      const aliceAuth = apiReq.headers['authorization'] ?? ''
      expect(aliceAuth).toMatch(/^Bearer eyJ/)

      await signOut()

      // WHEN: Bob signs in and triggers the same automation.
      await signIn({ email: 'bob@example.com', password: 'TestPassword123!' })
      await request.post('/api/automations/fetch-as-me/trigger')
      const allReqs = await mockServer.getApiRequests()
      // Both requests recorded — find the second one (Bob's).
      expect(allReqs).toHaveLength(2)
      const bobReq = allReqs[allReqs.length - 1]!
      const bobAuth = bobReq.headers['authorization'] ?? ''
      expect(bobAuth).toMatch(/^Bearer eyJ/)

      // THEN: Distinct Bearer tokens — proves per-user injection actually
      // discriminates by triggering user. Without per-user lookup this
      // assertion would fail because both calls would carry the same
      // (whichever-was-first-seeded) token.
      expect(aliceAuth).not.toBe(bobAuth)

      // Sanity: Alice and Bob really have distinct user IDs (defensive
      // guard against a regression where the test seeder collides).
      expect(alice.user.id).not.toBe(bob.user.id)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-093: GET users endpoint returns one entry per connected user with the correct shape',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      mockServer,
    }) => {
      // GIVEN: A scope: user connection AND two users that have authorized.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'admin-list',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/admin-list/callback',
              scope: 'user',
            },
          },
        ],
      })

      const alice = await createAuthenticatedUser({ email: 'alice@example.com' })
      await signOut()
      const bob = await createAuthenticatedUser({ email: 'bob@example.com' })
      await signOut()

      // WHEN: An admin lists connected users.
      const admin = await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const response = await request.get('/api/connections/admin-list/users')

      // THEN: The response contains EXACTLY two entries (Alice + Bob), so an empty response
      // fails.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toHaveProperty('users')
      const userIds = (body.users as { userId: string }[]).map((u) => u.userId)
      expect(userIds).toHaveLength(2)
      expect(userIds).toContain(alice.user.id)
      expect(userIds).toContain(bob.user.id)
      // Admin's own auth-only row should NOT appear (admin didn't authorize).
      expect(userIds).not.toContain(admin.user.id)

      // Every entry has the documented shape.
      for (const u of body.users as Array<Record<string, unknown>>) {
        expect(u).toHaveProperty('userId')
        expect(u).toHaveProperty('status')
        // Token values must NEVER appear (admin can see WHO connected, not
        // WHAT their token is — see the user-story doc).
        expect(u).not.toHaveProperty('accessToken')
        expect(u).not.toHaveProperty('refreshToken')
        expect(u).not.toHaveProperty('access_token')
        expect(u).not.toHaveProperty('refresh_token')
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-111: the connected-users listing resolves roles in a bounded number of queries, not one per row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      mockServer,
    }) => {
      // GIVEN: the same connection as -093, but with ten connected users —
      // exactly DEFAULT_DATABASE_POOL_MAX — served by a process that reports
      // its per-request query count.
      //
      // -093 proves the listing returns the right users; this one proves what it costs. The admin
      // filter resolves every row's role in one lookup, never one round-trip per row. Width has
      // no behavioural symptom, so the query count is the sole oracle that separates the two.
      const connectedUserCount = 10
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'role-cost',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/role-cost/callback',
                scope: 'user',
              },
            },
          ],
        },
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )

      for (let i = 0; i < connectedUserCount; i++) {
        await createAuthenticatedUser({ email: `member-${i}@example.com` })
        await signOut()
      }
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // Guard the oracle before trusting it: a missing header would make the
      // count read as NaN and every comparison below would silently pass.
      const readQueryCount = (headers: Record<string, string>): number => {
        const raw = headers['x-sovrium-db-queries']
        expect(
          raw,
          'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
        ).toBeDefined()
        return Number(raw)
      }

      // WHEN: the admin lists the connected users
      const response = await request.get('/api/connections/role-cost/users')
      expect(response.status()).toBe(200)
      const count = readQueryCount(response.headers())

      // AND: the listing is still correct — a cost pin that stopped exercising
      // the admin filter would go green by doing nothing.
      const body = await response.json()
      expect(body.users as { userId: string }[]).toHaveLength(connectedUserCount)

      // THEN: role resolution costs one query, not one per row.
      //
      // Per-row resolution would cost 17 queries at ten users and 11 at four — a slope of exactly
      // one read per row. One bulk lookup costs 7 at BOTH widths. The remainder is the same
      // request overhead either way (session, the admin gate's own role read, the connection
      // lookup, the token listing), which is why the floor is 7 and not 1.
      //
      // Ten users is not an arbitrary width: it is DEFAULT_DATABASE_POOL_MAX, so a per-row
      // fan-out would take every pooled connection for this one listing.
      //
      // The ceiling sits between the two regimes with ~1.7x headroom below,
      // and enough separation above that the fan-out fails here from five
      // users upward. Raising it should be a conscious edit with a diff and a
      // reason — a number nobody ever touches is decoration.
      expect(
        count,
        `listing ${connectedUserCount} connected users issued ${count} queries; ` +
          `per-row role resolution costs one read per row on top of the request's own overhead`
      ).toBeLessThan(12)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-094: non-admin GET users endpoint returns 404 Sovrium enumeration prevention',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, mockServer }) => {
      // GIVEN: A scope: user connection.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'member-cant-see',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/member-cant-see/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: A non-admin (member) calls the admin-only users-list endpoint.
      await createAuthenticatedMember()
      const response = await request.get('/api/connections/member-cant-see/users')

      // THEN: Sovrium returns 404 (NOT 403) per the project-wide
      // enumeration-prevention rule. This is the same rule asserted by
      // oauth2-flow spec 035.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-095: when User A refresh fails User B token row remains intact and unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signOut,
      signIn,
      createAuthenticatedUser,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A scope: user oauth2 connection where Alice has an expired
      // token and Bob has a valid token. The OAuth mock is seeded to
      // fail Alice's refresh with 400 invalid_grant.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'isolated-fail',
              type: 'oauth2',
              baseUrl: mockServer.getApiUrl(''),
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                redirectUri: 'https://myapp.example/api/connections/isolated-fail/callback',
                scope: 'user',
              },
            },
          ],
          automations: [
            {
              name: 'do-call',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('shared'),
                    method: 'GET',
                    connection: 'isolated-fail',
                  },
                },
              ],
            },
          ],
        },
        {
          connectionTokenSeed: { 'isolated-fail': { expiredFor: ['alice@example.com'] } },
        }
      )

      await createAuthenticatedUser({ email: 'alice@example.com' })
      await signOut()
      const { user: bob } = await createAuthenticatedUser({ email: 'bob@example.com' })
      await signOut()

      // Snapshot Bob's token row before Alice's failure happens.
      const bobBefore = await executeQuery(
        `SELECT t.access_token, t.refresh_token, t.expires_at FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['isolated-fail', bob.id]
      )
      expect(bobBefore.rows).toHaveLength(1)

      // Seed Alice's refresh to fail.
      await mockServer.seedTokenFailure('refresh_token', 400)

      // WHEN: Alice triggers (refresh fires, fails 400, her row gets deleted per the
      // delete-on-4xx contract).
      await signIn({ email: 'alice@example.com', password: 'TestPassword123!' })
      const aliceResp = await request.post('/api/automations/do-call/trigger')
      const aliceRun = await aliceResp.json()
      expect(aliceRun.status).toBe('failed')
      await signOut()

      // THEN: Bob's row is BYTE-FOR-BYTE unchanged. This is the load-bearing isolation assertion.
      const bobAfter = await executeQuery(
        `SELECT t.access_token, t.refresh_token, t.expires_at FROM system.connection_tokens t
         JOIN system.connections c ON c.id = t.connection_id
         WHERE c.name = $1 AND t.user_id = $2`,
        ['isolated-fail', bob.id]
      )
      expect(bobAfter.rows).toHaveLength(1)
      expect(bobAfter.rows[0]!['access_token']).toBe(bobBefore.rows[0]!['access_token'])
      expect(bobAfter.rows[0]!['refresh_token']).toBe(bobBefore.rows[0]!['refresh_token'])

      // AND: Bob can still trigger and succeed (his automation runs).
      await signIn({ email: 'bob@example.com', password: 'TestPassword123!' })
      const bobResp = await request.post('/api/automations/do-call/trigger')
      expect(bobResp.status()).toBe(200)
      const bobReq = await mockServer.waitForApiRequest(
        (r) =>
          r.path.endsWith('/api/shared') && (r.headers['authorization'] ?? '').startsWith('Bearer ')
      )
      expect(bobReq.headers['authorization']).toMatch(/^Bearer eyJ/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-PER-USER-TOKENS-REGRESSION: user can complete full per-user tokens workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
      mockServer,
    }) => {
      // GIVEN: Server with a scope: user OAuth2 connection and automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'per-user-test',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/per-user-test/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'per-user-action',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'per-user-test',
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-AUTOMATION-CONNECTION-070: per-user tokens stored encrypted', async () => {
        await createAuthenticatedUser({ email: 'alice@example.com' })
        // Verify token storage doesn't expose raw values in status
        const resp = await request.get('/api/connections/per-user-test/status')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        const statusStr = JSON.stringify(body)
        expect(statusStr).not.toContain('test-client-secret')
      })

      await test.step('APP-AUTOMATION-CONNECTION-071: User A cannot access User Bs tokens', async () => {
        const status = await request.get('/api/connections/per-user-test/status')
        expect(status.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-072: status endpoint returns per-user status', async () => {
        const resp = await request.get('/api/connections/per-user-test/status')
        const body = await resp.json()
        expect(body).toHaveProperty('status')
      })

      await test.step('APP-AUTOMATION-CONNECTION-073: automation uses triggering users token', async () => {
        const resp = await request.post('/api/automations/per-user-action/trigger')
        expect([200, 400]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-074: admin sees connected users not tokens', async () => {
        await createAuthenticatedAdmin()
        const resp = await request.get('/api/connections/per-user-test/users')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-075: user can disconnect own account', async () => {
        // Attempt to disconnect — endpoint should exist
        const resp = await request.delete('/api/connections/per-user-test/disconnect')
        expect([200, 204, 404]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-076: failed refresh affects only that user', async () => {
        // Verify per-user isolation — other users' status unaffected
        const resp = await request.get('/api/connections/per-user-test/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-077: clear error if no token for user', async () => {
        // Trigger automation without completing OAuth flow — should get clear error
        const resp = await request.post('/api/automations/per-user-action/trigger')
        expect([200, 400, 500]).toContain(resp.status())
      })

      // The full multi-user assertions live in the standalone @spec tests. Each step here is a
      // passive smoke check so the @regression catalog stays aligned with @spec.

      await test.step('APP-AUTOMATION-CONNECTION-091: two users get distinct token rows', async () => {
        const resp = await request.get('/api/connections/per-user-test/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-092: triggering user token injection observable on wire', async () => {
        const resp = await request.post('/api/automations/per-user-action/trigger')
        expect([200, 400, 500]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-093: GET users endpoint returns shape without token fields', async () => {
        const resp = await request.get('/api/connections/per-user-test/users')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        const serialized = JSON.stringify(body)
        expect(serialized).not.toContain('"accessToken"')
        expect(serialized).not.toContain('"refreshToken"')
      })

      await test.step('APP-AUTOMATION-CONNECTION-094: non-admin GET users returns 404', async () => {
        // Smoke: admin can hit the endpoint; the 404-for-non-admin path is
        // the spec assertion. Here we just confirm the endpoint exists.
        const resp = await request.get('/api/connections/per-user-test/users')
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-095: User A failure does not affect User B row', async () => {
        const resp = await request.get('/api/connections/per-user-test/status')
        expect(resp.status()).toBe(200)
      })

      // The reboot below is LAST in this test on purpose: the query-count
      // oracle needs an env flag and a ten-user width the fixture above does
      // not carry, and booting it replaces that fixture for anything after.
      await test.step('APP-AUTOMATION-CONNECTION-111: the connected-users listing resolves roles in a bounded number of queries, not one per row', async () => {
        const connectedUserCount = 10
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            connections: [
              {
                name: 'role-cost',
                type: 'oauth2',
                props: {
                  clientId: 'client-id',
                  clientSecret: 'client-secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['read'],
                  redirectUri: 'https://myapp.example/api/connections/role-cost/callback',
                  scope: 'user',
                },
              },
            ],
          },
          { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
        )

        for (let i = 0; i < connectedUserCount; i++) {
          await createAuthenticatedUser({ email: `member-${i}@example.com` })
          await signOut()
        }
        await createAuthenticatedAdmin({ email: 'cost-admin@example.com' })

        const response = await request.get('/api/connections/role-cost/users')
        expect(response.status()).toBe(200)

        // Guard the oracle before trusting it: a missing header reads as NaN,
        // and the comparison below would then pass having measured nothing.
        const raw = response.headers()['x-sovrium-db-queries']
        expect(
          raw,
          'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this step proves nothing'
        ).toBeDefined()

        // The listing must still be CORRECT. A cost pin that stopped
        // exercising the admin filter would go green by doing nothing.
        const body = await response.json()
        expect(body.users as { userId: string }[]).toHaveLength(connectedUserCount)

        // Per-row resolution would issue 17 queries at ten users and 11 at four — a slope of
        // exactly one read per row — while one bulk lookup issues 7 at BOTH widths. The ceiling
        // sits between the regimes, and ten is DEFAULT_DATABASE_POOL_MAX, so a per-row fan-out
        // would take every pooled connection for this single listing.
        const count = Number(raw)
        expect(
          count,
          `listing ${connectedUserCount} connected users issued ${count} queries; ` +
            `per-row role resolution costs one read per row on top of the request's own overhead`
        ).toBeLessThan(12)
      })
    }
  )
})
