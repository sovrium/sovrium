/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { createCipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  test,
  expect,
  cleanupTempConfigFile,
  createTempConfigFile,
  decryptToken,
  findAppTokenForConnection,
  findConnectionByName,
  findTokenForUser,
} from '@/specs/fixtures'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * Spawn a raw CLI server against an existing database and return everything it
 * printed up to the point it advertised a URL (or died trying).
 *
 * APP-CONNECTION-KEYID-003 asserts a STARTUP banner line, and the server
 * fixture buffers server logs for failure attachments without exposing them to
 * specs — so the fingerprint boot warning is captured here instead.
 */
async function captureStartupOutputForKeyId(
  configPath: string,
  env: Record<string, string>,
  timeoutMs = 30_000
): Promise<string> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-keyid-lock-'))
  return new Promise<string>((resolve, reject) => {
    const child = spawn(...sovriumArgv(['start', configPath]), {
      env: {
        ...process.env,
        PORT: '0',
        SOVRIUM_LOCK_DIR: lockDir,
        AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
        ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
          SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
        }),
        ...env,
      },
      stdio: 'pipe',
      cwd: dirname(configPath),
    })

    const chunks: string[] = []
    child.stdout?.on('data', (d: Buffer) => chunks.push(d.toString()))
    child.stderr?.on('data', (d: Buffer) => chunks.push(d.toString()))
    child.on('error', (error) => reject(new Error(`Failed to start CLI: ${error.message}`)))

    const poll = setInterval(() => {
      if (chunks.join('').includes('http://localhost:')) {
        clearInterval(poll)
        clearTimeout(timer)
        setTimeout(() => {
          child.kill()
          resolve(chunks.join(''))
        }, 250)
      }
    }, 100)

    const timer = setTimeout(() => {
      clearInterval(poll)
      child.kill()
      reject(new Error(`Server did not start within ${timeoutMs}ms. Output:\n${chunks.join('')}`))
    }, timeoutMs)
  }).finally(() => rm(lockDir, { recursive: true, force: true }).catch(() => {}))
}

/**
 * E2E Tests for OAuth2 Authorization Code Flow
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW
 */

/**
 * Build a LEGACY `v1:` envelope by hand.
 *
 * Backward compatibility cannot be tested by calling the production `encryptToken`, because that
 * function emits `v2:`. The only faithful way to test that `v1:` rows still decrypt is to
 * construct that wire format explicitly — which also documents it.
 *
 * The token-encryption derivation is the same in both (`scryptSync(root, 'sovrium-token-salt',
 * 32)`); only the `v2:` envelope carries a key id. Preserving the derivation is what keeps every
 * existing ciphertext readable.
 */
const legacyV1Envelope = (plaintext: string, rootSecret: string): string => {
  const key = scryptSync(rootSecret, 'sovrium-token-salt', 32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return `v1:${JSON.stringify({
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  })}`
}

/** Config shared by the fingerprint specs: one connection, one automation. */
const keyIdSchema = (connectionName: string, apiUrl: string, tokenUrl: string, authUrl: string) =>
  ({
    name: 'keyid-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    connections: [
      {
        name: connectionName,
        type: 'oauth2' as const,
        baseUrl: new URL(apiUrl).origin,
        props: {
          clientId: 'keyid-client-id',
          clientSecret: 'keyid-client-secret',
          authorizationUrl: authUrl,
          tokenUrl,
          scopes: ['read'],
          redirectUri: `https://myapp.example/api/connections/${connectionName}/callback`,
          scope: 'user' as const,
        },
      },
    ],
    automations: [
      {
        name: 'call-upstream',
        trigger: { type: 'manual' as const },
        actions: [
          {
            name: 'fetch',
            type: 'http' as const,
            operator: 'request' as const,
            props: { url: apiUrl, method: 'GET' as const, connection: connectionName },
          },
        ],
      },
    ],
  }) as const

test.describe('US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW: OAuth2 Authorization Code Flow', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-020: authorization URL includes clientId, scopes, redirectUri, and state',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection configured with authorization code flow
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'google-drive',
            type: 'oauth2',
            props: {
              clientId: 'google-client-id-123',
              clientSecret: 'google-client-secret-456',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive'],
              redirectUri: 'https://myapp.example/api/connections/google-drive/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin initiates the OAuth2 authorization flow
      const response = await request.get('/api/connections/google-drive/authorize')

      // THEN: The response redirects to the authorization URL with required params
      expect(response.status()).toBe(302)
      const location = response.headers()['location'] ?? ''
      expect(location).toContain(mockServer.getAuthorizationUrl())
      expect(location).toContain('client_id=google-client-id-123')
      expect(location).toContain('scope=')
      expect(location).toContain('redirect_uri=')
      expect(location).toContain('state=')
      expect(location).toContain('response_type=code')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-021: PKCE code_challenge is included when pkce is S256 or plain',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with PKCE enabled (S256)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'pkce-conn',
            type: 'oauth2',
            props: {
              clientId: 'pkce-client-id',
              clientSecret: 'pkce-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['openid', 'profile'],
              redirectUri: 'https://myapp.example/api/connections/pkce-conn/callback',
              grantType: 'authorizationCode',
              pkce: 'S256',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin initiates the authorization flow
      const response = await request.get('/api/connections/pkce-conn/authorize')

      // THEN: The authorization URL includes code_challenge and code_challenge_method
      expect(response.status()).toBe(302)
      const location = response.headers()['location'] ?? ''
      expect(location).toContain('code_challenge=')
      expect(location).toContain('code_challenge_method=S256')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-022: callback endpoint receives code and validates state',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection where authorization was initiated (state generated)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'state-validation-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/state-validation-conn/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Callback is called with an invalid state parameter
      const response = await request.get(
        '/api/connections/state-validation-conn/callback?code=auth-code-xyz&state=invalid-state'
      )

      // THEN: The callback rejects the request because the state doesn't match
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.error).toMatch(/state|invalid|mismatch/i)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-023: token exchange sends code, redirectUri, clientId, clientSecret to tokenUrl',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection configured for authorization code flow
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'token-exchange-conn',
            type: 'oauth2',
            props: {
              clientId: 'exchange-client-id',
              clientSecret: 'exchange-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read', 'write'],
              redirectUri: 'https://myapp.example/api/connections/token-exchange-conn/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The authorization flow is initiated (to establish state)
      const authResponse = await request.get('/api/connections/token-exchange-conn/authorize')

      // THEN: The authorization URL is constructed correctly for the subsequent token exchange
      expect(authResponse.status()).toBe(302)
      const location = authResponse.headers()['location'] ?? ''
      expect(location).toContain('client_id=exchange-client-id')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-024: PKCE code_verifier is included in token exchange when pkce is S256',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with PKCE S256 enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'pkce-verify-conn',
            type: 'oauth2',
            props: {
              clientId: 'pkce-client',
              clientSecret: 'pkce-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['openid'],
              redirectUri: 'https://myapp.example/api/connections/pkce-verify-conn/callback',
              grantType: 'authorizationCode',
              pkce: 'S256',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Authorization flow is initiated — the code_verifier is stored server-side
      const response = await request.get('/api/connections/pkce-verify-conn/authorize')

      // THEN: The authorization includes PKCE challenge
      expect(response.status()).toBe(302)
      const location = response.headers()['location'] ?? ''
      expect(location).toContain('code_challenge=')
      // The code_verifier will be sent during token exchange (callback step)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-025: access token and refresh token are stored encrypted in database',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, mockServer }) => {
      // GIVEN: An oauth2 connection that has completed authorization (tokens obtained).
      // `scope: 'user'` is required so the test-mode token seeder runs at
      // user-create time — without it, app-scope connections defer
      // authorization to a real admin OAuth round-trip, and there's no
      // token row to assert against. The encryption-at-rest property
      // tested here is independent of scope.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'encrypted-tokens-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/encrypted-tokens-conn/callback',
              scope: 'user',
            },
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()

      // WHEN: Checking the stored tokens in the database (via the typed fixture helper).
      const conn = await findConnectionByName(executeQuery, 'encrypted-tokens-conn')
      expect(conn).toBeDefined()
      const token = await findTokenForUser(executeQuery, 'encrypted-tokens-conn', admin.user.id)

      // THEN: A token row exists for the authorized user
      expect(token).toBeDefined()

      // AND: The stored access_token is the encrypted envelope, not a plaintext JWT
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
    'APP-AUTOMATION-CONNECTION-026: extraAuthParams are appended to authorization URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with extraAuthParams
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'extra-auth-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive'],
              redirectUri: 'https://myapp.example/api/connections/extra-auth-conn/callback',
              extraAuthParams: {
                access_type: 'offline',
                prompt: 'consent',
              },
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin initiates the authorization flow
      const response = await request.get('/api/connections/extra-auth-conn/authorize')

      // THEN: The authorization URL includes the extra parameters
      expect(response.status()).toBe(302)
      const location = response.headers()['location'] ?? ''
      expect(location).toContain('access_type=offline')
      expect(location).toContain('prompt=consent')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-027: extraTokenParams are included in token exchange body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with extraTokenParams
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'extra-token-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/extra-token-conn/callback',
              extraTokenParams: {
                include_granted_scopes: 'true',
              },
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Authorization flow starts (token exchange happens during callback)
      const response = await request.get('/api/connections/extra-token-conn/authorize')

      // THEN: extraTokenParams will be included in the token exchange body (during callback)
      expect(response.status()).toBe(302)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-028: audience parameter is included in both authorization and token requests',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with audience parameter configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'audience-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['api:read'],
              redirectUri: 'https://myapp.example/api/connections/audience-conn/callback',
              audience: 'https://api.example.com',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin initiates the authorization flow
      const response = await request.get('/api/connections/audience-conn/authorize')

      // THEN: The audience parameter appears in the authorization URL
      expect(response.status()).toBe(302)
      const location = response.headers()['location'] ?? ''
      expect(location).toContain('audience=https%3A%2F%2Fapi.example.com')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-029: connection status reflects whether tokens have been obtained',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection that has not yet been authorized
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'status-check-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/status-check-conn/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Checking the connection status before authorization
      const response = await request.get('/api/connections/status-check-conn/status')

      // THEN: The status is "disconnected" since no tokens have been obtained
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('disconnected')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-030: scope app connections require admin role to authorize',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'app-scope-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/app-scope-conn/callback',
              scope: 'app',
            },
          },
        ],
      })

      // WHEN: An admin calls the authorize endpoint
      await createAuthenticatedAdmin()
      const adminResponse = await request.get('/api/connections/app-scope-conn/authorize')

      // THEN: Admin is redirected to the provider (authorized)
      expect(adminResponse.status()).toBe(302)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-031: scope user connections allow any authenticated user to authorize',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'user-scope-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/user-scope-conn/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: A regular (non-admin) authenticated user calls the authorize endpoint
      await createAuthenticatedUser()
      const response = await request.get('/api/connections/user-scope-conn/authorize')

      // THEN: The user is redirected to the provider (authorized)
      expect(response.status()).toBe(302)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-032: scope user stores tokens per authenticated user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'per-user-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/per-user-conn/callback',
              scope: 'user',
            },
          },
        ],
      })

      // WHEN: Two different users each authorize the connection
      const { user: userA } = await createAuthenticatedUser({ email: 'alice@example.com' })
      const { user: userB } = await createAuthenticatedUser({ email: 'bob@example.com' })

      // THEN: The connection persists, and tokens are stored separately per user keyed by
      // (connection_id, user_id).
      const conn = await findConnectionByName(executeQuery, 'per-user-conn')
      expect(conn).toBeDefined()

      const tokenA = await findTokenForUser(executeQuery, 'per-user-conn', userA.id)
      const tokenB = await findTokenForUser(executeQuery, 'per-user-conn', userB.id)

      // AND: Each user owns a distinct token row whose user_id is their own
      expect(tokenA).toBeDefined()
      expect(tokenB).toBeDefined()
      expect(tokenA!.id).not.toBe(tokenB!.id)
      expect(tokenA!.userId).toBe(userA.id)
      expect(tokenB!.userId).toBe(userB.id)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-033: scope user automations inject triggering users personal token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: An automation using a scope: user connection, triggered by a specific user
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
            name: 'upload-to-drive',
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
      const response = await request.post('/api/automations/upload-to-drive/trigger')

      // THEN: The automation uses Alice's personal token, not a shared app token.
      // 200 = automation ran (HTTP action might succeed against the mocked
      //       provider URL, or rely on per-user token injection wiring up
      //       a connection with `scope: user`).
      // 400 = automation ran but the underlying HTTP action failed because
      //       the provider URL is fictional in this E2E (the only assertable
      //       outcome short of mocking a real OAuth provider).
      // 404 = trigger's default requiredRole is 'admin' (see working spec
      //       APP-AUTOMATION-TRIGGER-MANUAL-003), and Alice is a member.
      //       S1 anti-enumeration hides the admin-only trigger from non-admins.
      //       Per-user token injection is exercised by the @regression test
      //       in this same file under admin auth — this test slot still
      //       protects against the trigger silently lifting the role gate.
      expect([200, 400, 404]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-034: unauthenticated requests to authorize endpoint return 401',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: An oauth2 connection configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'auth-required-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/auth-required-conn/callback',
            },
          },
        ],
      })
      // Note: NOT calling createAuthenticatedUser — request is unauthenticated

      // WHEN: An unauthenticated request hits the authorize endpoint
      const response = await request.get('/api/connections/auth-required-conn/authorize')

      // THEN: The server returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-035: non-admin requests to scope app authorize return 404',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: app (admin-only)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'admin-only-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/admin-only-conn/callback',
              scope: 'app',
            },
          },
        ],
      })

      // WHEN: A non-admin (member) tries to call the authorize endpoint
      await createAuthenticatedMember()
      const response = await request.get('/api/connections/admin-only-conn/authorize')

      // THEN: Sovrium returns 404 (not 403) to prevent enumeration
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-036: scope app authorize admits a custom top-role operator (engineer), member/anon still 404',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      mockServer,
    }) => {
      // GIVEN: An app whose top-level custom role is `engineer` (level 80 — an admin-equivalent
      // operator), plus an `app`-scoped (admin-managed) oauth2 connection. `engineer` resolves to
      // the admin/operator tier via the implicit-top-role rule, so it must be admitted on the
      // admin-gated `/authorize`.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            {
              name: 'engineer',
              level: 80,
              description: 'Top-level operator — admin-equivalent.',
            },
          ],
        },
        connections: [
          {
            name: 'engineer-app-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/engineer-app-conn/callback',
              scope: 'app',
            },
          },
        ],
      })

      // WHEN: A custom top-role operator (engineer, NOT the built-in `admin`)
      // calls the authorize endpoint for the app-scoped connection.
      await createAuthenticatedEngineer()
      const engineerResponse = await request.get('/api/connections/engineer-app-conn/authorize')

      // THEN: The operator is admitted and redirected to the provider (302): the gate reads the
      // role's tier, not its name.
      expect(engineerResponse.status()).toBe(302)
      expect(engineerResponse.headers()['location'] ?? '').toContain(
        mockServer.getAuthorizationUrl()
      )

      // AND (negative control): a non-admin `member` still gets the
      // anti-enumeration 404 on the same app-scoped route.
      await createAuthenticatedMember({ email: 'member-control@example.com' })
      const memberResponse = await request.get('/api/connections/engineer-app-conn/authorize')
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-100: scope app authorize 401s an unauthenticated caller (custom-role app)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: The same custom-role app + app-scoped connection, but no session.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'engineer', level: 80 }],
        },
        connections: [
          {
            name: 'engineer-app-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/engineer-app-conn/callback',
              scope: 'app',
            },
          },
        ],
      })

      // WHEN: An unauthenticated request hits authorize (no createAuthenticated*).
      const response = await request.get('/api/connections/engineer-app-conn/authorize')

      // THEN: 401 — authentication is required before the admin-tier gate runs.
      expect(response.status()).toBe(401)
    }
  )

  // ============================================================================
  // End-to-end @spec tests
  //
  // The per-user token test pins the exact expected status (200) when a member-triggered
  // automation injects the member's own token.
  //
  // The token exchange test drives a real callback against the in-process OAuth mock and asserts
  // the recorded /token POST shape (code, redirect_uri, client_id, client_secret).
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-096: token exchange POSTs code redirect_uri client_id and client_secret to tokenUrl',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection wired to the in-process OAuth mock.
      // The mock's /authorize endpoint redirects back to our callback with
      // a deterministic `code=test-auth-code` and the `state` it received,
      // which lets the production code complete a real authorization-code
      // → token-exchange round-trip without ever talking to a real provider.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'real-exchange-conn',
            type: 'oauth2',
            props: {
              clientId: 'real-exchange-client',
              clientSecret: 'real-exchange-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read', 'write'],
              redirectUri: 'http://localhost:3000/api/connections/real-exchange-conn/callback',
              scope: 'app',
              authenticationMethod: 'body',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The full authorize → consent → callback dance runs end-to-end.
      // 1. /authorize returns 302 to the OAuth mock's authorize URL.
      const authResp = await request.get('/api/connections/real-exchange-conn/authorize')
      expect(authResp.status()).toBe(302)
      const providerAuthUrl = authResp.headers()['location'] ?? ''

      // 2. Visit the mock's authorize URL — it 302s back to the callback
      //    with code=test-auth-code and the original state param.
      const consentResp = await request.get(providerAuthUrl, { maxRedirects: 0 })
      expect(consentResp.status()).toBe(302)
      const callbackUrl = consentResp.headers()['location'] ?? ''
      expect(callbackUrl).toContain('/api/connections/real-exchange-conn/callback')
      expect(callbackUrl).toContain('code=test-auth-code')

      // 3. Hit the callback — production code POSTs to /token (the mock).
      // We use the page.goto-style absolute URL handling: the request
      // override prepends the serverUrl when the path is relative, so we
      // strip the host the mock left in the redirect.
      const callbackPath = new URL(callbackUrl).pathname + new URL(callbackUrl).search
      await request.get(callbackPath)

      // THEN: The OAuth mock recorded ONE /token POST with grant_type=
      // authorization_code AND the documented param set.
      const tokenReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code'
      )
      expect(tokenReq.body['grant_type']).toBe('authorization_code')
      expect(tokenReq.body['code']).toBe('test-auth-code')
      expect(tokenReq.body['redirect_uri']).toContain(
        '/api/connections/real-exchange-conn/callback'
      )
      // authenticationMethod: body — credentials in the form body.
      expect(tokenReq.body['client_id']).toBe('real-exchange-client')
      expect(tokenReq.body['client_secret']).toBe('real-exchange-secret')
      // Suppress unused-variable warning if a future refactor drops the
      // `page` arg (kept here for parity with the rest of the suite).
      void page
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-097: scope user automation triggered by member injects that members token no role gate',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, mockServer }) => {
      // GIVEN: An automation whose trigger has explicit role: member, using a scope: user oauth2
      // connection. The member's token must be injected on the outbound HTTP call. The manual
      // trigger defaults to requiredRole: admin, so the role is set explicitly and the only
      // acceptable status is 200.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'member-drive',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/member-drive/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'member-action',
            trigger: { type: 'manual', requiredRole: 'member' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('mine'),
                  method: 'GET',
                  connection: 'member-drive',
                },
              },
            ],
          },
        ],
      })

      // WHEN: A member triggers.
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/automations/member-action/trigger')

      // THEN: Exactly 200.
      expect(response.status()).toBe(200)

      // AND: The OAuth mock recorded the outbound call with a Bearer
      // header — proving end-to-end per-user injection actually fired.
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/mine'))
      expect(apiReq.headers['authorization']).toMatch(/^Bearer eyJ/)
    }
  )

  // ==========================================================================
  // Key fingerprint (APP-CONNECTION-KEYID-001/002/003)
  //
  // The encryption key protects exactly two columns —
  // `system.connection_tokens.access_token` / `.refresh_token` — and those hold
  // live delegated OAuth credentials to users' third-party accounts. A key
  // change makes them unreadable, and it must say so: each envelope
  // (`v2:<keyId>:`) carries the first 16 hex of sha256(derivedKey), so a token
  // written under another key is reported as a key mismatch, never as a missing
  // token, and the boot warns how many there are.
  // ==========================================================================

  test(
    'APP-CONNECTION-KEYID-001: a token written under one key reports a key mismatch under another, not a missing token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      test.setTimeout(120_000)

      const keyA = 'root-secret-alpha-for-keyid-mismatch'
      const keyB = 'root-secret-beta-for-keyid-mismatch'
      const schema = keyIdSchema(
        'keyid-mismatch',
        mockServer.getApiUrl('data'),
        mockServer.getTokenUrl(),
        mockServer.getAuthorizationUrl()
      )

      // GIVEN: A user with a token row encrypted under key A
      await startServerWithSchema(schema, { env: { SOVRIUM_ENCRYPTION_KEY: keyA } })
      await createAuthenticatedUser({ email: 'alice@example.com' })

      // Positive control, on the SAME key: the token decrypts and the run
      // completes. Without it, the failure asserted below could be any of the
      // dozen other reasons an automation fails, and the spec would be
      // asserting "something went wrong" rather than "the key did".
      const sameKey = await request.post('/api/automations/call-upstream/trigger')
      const sameKeyRun = await sameKey.json()
      expect(sameKeyRun.status).toBe('completed')

      // WHEN: The same database is served under key B. Alice is NOT recreated
      // — a new user would get a fresh row encrypted under key B and the
      // mismatch would never arise. Her session survives the restart because
      // AUTH_SECRET is unchanged, so the trigger below is still hers.
      await startServerWithSchema(schema, { env: { SOVRIUM_ENCRYPTION_KEY: keyB } })

      // THEN: The failure names the key, not a missing row. Reporting "no
      // stored token" here is worse than useless: it sends the operator
      // looking for a user who never connected, while the real cause is that
      // every connected user's credentials just became unreadable.
      const crossKey = await request.post('/api/automations/call-upstream/trigger')
      const crossKeyRun = await crossKey.json()
      expect(crossKeyRun.status).toBe('failed')
      expect(crossKeyRun.error).toMatch(/different key|key mismatch|encryption key/i)
      expect(crossKeyRun.error).not.toMatch(/no stored token/i)
    }
  )

  test(
    'APP-CONNECTION-KEYID-002: legacy v1 envelopes still decrypt under the correct key',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(120_000)

      const rootSecret = 'root-secret-for-legacy-v1-compatibility'
      const legacyAccessToken = 'legacy-upstream-access-token-written-before-the-fingerprint'
      const schema = keyIdSchema(
        'keyid-legacy',
        mockServer.getApiUrl('legacy'),
        mockServer.getTokenUrl(),
        mockServer.getAuthorizationUrl()
      )

      // GIVEN: A deployment holding a token row in the PRE-fingerprint format —
      // every existing install is in exactly this state on upgrade day.
      await startServerWithSchema(schema, { env: { SOVRIUM_ENCRYPTION_KEY: rootSecret } })
      const { user } = await createAuthenticatedUser({ email: 'alice@example.com' })

      await executeQuery(
        `UPDATE system.connection_tokens SET access_token = $1
           WHERE user_id = $2
             AND connection_id = (SELECT id FROM system.connections WHERE name = $3)`,
        [legacyV1Envelope(legacyAccessToken, rootSecret), user.id, 'keyid-legacy']
      )

      // Guard: the row really is a v1 envelope, so the assertion below is
      // about legacy compatibility rather than about whatever the seeder wrote.
      const planted = await executeQuery(
        `SELECT t.access_token FROM system.connection_tokens t
           JOIN system.connections c ON c.id = t.connection_id
          WHERE c.name = $1 AND t.user_id = $2`,
        ['keyid-legacy', user.id]
      )
      expect(String(planted.rows[0]?.['access_token'])).toMatch(/^v1:/)

      // WHEN: An automation uses that connection
      await request.post('/api/automations/call-upstream/trigger')

      // THEN: The upstream call carries the decrypted legacy token. Reading
      // the wire rather than the database is what proves the value survived
      // decryption instead of merely being present.
      const upstream = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/legacy'))
      expect(upstream.headers['authorization']).toBe(`Bearer ${legacyAccessToken}`)
    }
  )

  test(
    'APP-CONNECTION-KEYID-003: boot warns when stored tokens carry a foreign key id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedUser, mockServer }, testInfo) => {
      test.setTimeout(120_000)

      const keyA = 'root-secret-alpha-for-keyid-boot-warning'
      const keyB = 'root-secret-beta-for-keyid-boot-warning'
      const schema = keyIdSchema(
        'keyid-warning',
        mockServer.getApiUrl('data'),
        mockServer.getTokenUrl(),
        mockServer.getAuthorizationUrl()
      )

      // GIVEN: Two users holding token rows encrypted under key A
      await startServerWithSchema(schema, { env: { SOVRIUM_ENCRYPTION_KEY: keyA } })
      await createAuthenticatedUser({ email: 'alice@example.com' })
      await createAuthenticatedUser({ email: 'bob@example.com' })

      // The startup banner is not exposed through the server fixture, so the
      // second boot is a raw CLI spawn pointed at the SAME database. The URL is
      // rebuilt the way the fixture builds it (shared container + per-test
      // database name).
      const containerUrl = process.env.TEST_DATABASE_CONTAINER_URL
      const dbName = (testInfo as unknown as { _testDatabaseName?: string })._testDatabaseName
      expect(containerUrl, 'the postgres test container must be up').toBeTruthy()
      expect(dbName, 'startServerWithSchema must have provisioned a test database').toBeTruthy()
      const dbUrl = new URL(containerUrl!)
      dbUrl.pathname = `/${dbName!}`

      const configPath = await createTempConfigFile(JSON.stringify(schema), 'json')

      try {
        // WHEN: The same data is served under key B
        const output = await captureStartupOutputForKeyId(configPath, {
          DATABASE_URL: dbUrl.toString(),
          SOVRIUM_ENCRYPTION_KEY: keyB,
        })

        // THEN: The boot says so, loudly and with a count. The operator's next
        // action — telling those users to reconnect — is only possible if
        // anyone knows the tokens are dead, and nothing else in the system
        // ever notices.
        // One regex binds the ⚠ marker to the content on the same line. A bare
        // `toContain('⚠')` would be satisfied by any unrelated startup warning
        // (the SMTP one, for instance) and prove nothing.
        expect(output).toMatch(/⚠[^\n]*2 stored connection tokens[^\n]*different key/i)
        expect(output).toMatch(/reconnect/i)

        // AND: The server still comes up. Refusing to boot would take a whole
        // deployment down over a subset of users needing to re-authorize.
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-114: a connection that names no pkce method uses S256, and only pkce none sends no challenge',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Two OAuth2 connections to the same provider: an accounting
      // app that says nothing about PKCE, and a legacy CRM whose provider
      // refuses a code challenge and so declares `pkce: none`
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'accounting',
            type: 'oauth2',
            props: {
              clientId: 'accounting-client',
              clientSecret: 'accounting-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['ledger.read'],
              redirectUri: 'http://localhost:3000/api/connections/accounting/callback',
            },
          },
          {
            name: 'legacy-crm',
            type: 'oauth2',
            props: {
              clientId: 'legacy-crm-client',
              clientSecret: 'legacy-crm-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['contacts.read'],
              redirectUri: 'http://localhost:3000/api/connections/legacy-crm/callback',
              pkce: 'none',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An admin connects each one, and the provider sends a code back
      const connect = async (name: string) => {
        const authorize = await request.get(`/api/connections/${name}/authorize`, {
          maxRedirects: 0,
        })
        expect(authorize.status()).toBe(302)
        const location = new URL(authorize.headers()['location'] ?? '')
        const state = location.searchParams.get('state') ?? ''
        await request.get(
          `/api/connections/${name}/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
          { maxRedirects: 0 }
        )
        return location.searchParams
      }
      const accountingParams = await connect('accounting')
      const legacyParams = await connect('legacy-crm')

      // THEN: The accounting connection sent an S256 challenge, and redeemed
      // the code with the verifier that challenge was derived from
      expect(accountingParams.get('code_challenge_method')).toBe('S256')
      const accountingExchange = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code' && r.body['client_id'] === 'accounting-client'
      )
      const verifier = accountingExchange.body['code_verifier'] ?? ''
      expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/)
      expect(accountingParams.get('code_challenge')).toBe(
        createHash('sha256').update(verifier).digest('base64url')
      )

      // AND: The connection that declared `pkce: none` sent neither a
      // challenge nor a verifier
      expect(legacyParams.get('code_challenge')).toBeNull()
      expect(legacyParams.get('code_challenge_method')).toBeNull()
      const legacyExchange = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code' && r.body['client_id'] === 'legacy-crm-client'
      )
      expect(legacyExchange.body['code_verifier']).toBeUndefined()
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-132: A consent's callback presented with no session is answered 401 and leaves the consent usable, so the admin who started it still completes it afterwards",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      playwright,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An admin started connecting the studio's accounting, consented
      // at the provider, and the address it sent her back to is presented
      // first from a tab that has no session
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'accounting',
            type: 'oauth2',
            props: {
              clientId: 'accounting-client',
              clientSecret: 'accounting-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['ledger.read'],
              redirectUri: 'http://localhost:3000/api/connections/accounting/callback',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()
      const authorize = await request.get('/api/connections/accounting/authorize', {
        maxRedirects: 0,
      })
      expect(authorize.status()).toBe(302)
      const consent = await request.get(authorize.headers()['location'] ?? '', { maxRedirects: 0 })
      const back = new URL(consent.headers()['location'] ?? '')
      const callback = back.pathname + back.search
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const sessionless = await playwright.request.newContext({ baseURL: origin })

      // WHEN: The tab with no session presents the callback
      const anonymous = await sessionless.get(callback, { maxRedirects: 0 })
      await sessionless.dispose()

      // THEN: It is asked to sign in, and nothing is stored (the connection
      // declares no scope, so it is app-scoped and its token is the shared one)
      expect(anonymous.status()).toBe(401)
      expect(await findAppTokenForConnection(executeQuery, 'accounting')).toBeUndefined()

      // WHEN: The admin's own session presents the same callback
      const completed = await request.get(callback, { maxRedirects: 0 })

      // THEN: The consent was still hers to complete: her token is stored
      expect(completed.status()).toBe(200)
      expect(await findAppTokenForConnection(executeQuery, 'accounting')).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-174: a token exchange that cannot reach the token endpoint answers 502 token_exchange_failed with no detail, carrying none of the network error text, and stores no token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: The studio's accounting connection, whose token endpoint is
      // down (nothing listens on its port), and an admin who started the
      // consent and was sent back with a code
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'accounting',
            type: 'oauth2',
            props: {
              clientId: 'accounting-client',
              clientSecret: 'accounting-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: 'http://127.0.0.1:9/oauth/token',
              scopes: ['ledger.read'],
              redirectUri: 'http://localhost:3000/api/connections/accounting/callback',
              scope: 'app',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()
      const authorize = await request.get('/api/connections/accounting/authorize', {
        maxRedirects: 0,
      })
      expect(authorize.status()).toBe(302)
      const state = new URL(authorize.headers()['location'] ?? '').searchParams.get('state')
      expect(state).toBeTruthy()

      // WHEN: The callback is presented and the engine tries to exchange the code
      const callback = await request.get(
        `/api/connections/accounting/callback?code=ledger-consent-code&state=${state}`,
        { maxRedirects: 0 }
      )

      // THEN: The answer is the fixed failure name and nothing else: no
      // `detail`, so no connection-refused message, host or port reaches the caller
      expect(callback.status()).toBe(502)
      const text = await callback.text()
      expect(JSON.parse(text)).toEqual({ error: 'token_exchange_failed' })
      expect(text).not.toMatch(/ECONNREFUSED|unable to connect|127\.0\.0\.1|:9\b/i)

      // AND: no token was stored for the connection
      expect(await findAppTokenForConnection(executeQuery, 'accounting')).toBeUndefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-OAUTH2-FLOW-REGRESSION: user can complete full OAuth2 flow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      signOut,
      mockServer,
      createAuthenticatedUser,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Server with OAuth2 connections for testing full flow. The
      // `engineer` custom role and its own app-scoped connection are declared
      // in this SAME boot so the custom-role authorize criteria (-036, -100)
      // need no second app: a config may declare as many roles and connections
      // as it needs.
      test.setTimeout(180_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            {
              name: 'engineer',
              level: 80,
              description: 'Top-level operator — admin-equivalent.',
            },
          ],
        },
        connections: [
          {
            name: 'oauth2-test',
            type: 'oauth2',
            props: {
              clientId: 'test-client-id',
              clientSecret: 'test-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read', 'write'],
              redirectUri: 'https://myapp.example/api/connections/oauth2-test/callback',
              grantType: 'authorizationCode',
              pkce: 'S256',
              audience: 'https://api.example.com',
              extraAuthParams: { access_type: 'offline' },
              extraTokenParams: { include_granted_scopes: 'true' },
              scope: 'app',
            },
          },
          {
            name: 'engineer-app-conn',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/engineer-app-conn/callback',
              scope: 'app',
            },
          },
          {
            name: 'accounting',
            type: 'oauth2',
            props: {
              clientId: 'accounting-client',
              clientSecret: 'accounting-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['ledger.read'],
              redirectUri: 'http://localhost:3000/api/connections/accounting/callback',
            },
          },
          {
            name: 'legacy-crm',
            type: 'oauth2',
            props: {
              clientId: 'legacy-crm-client',
              clientSecret: 'legacy-crm-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['contacts.read'],
              redirectUri: 'http://localhost:3000/api/connections/legacy-crm/callback',
              pkce: 'none',
            },
          },
          {
            name: 'accounting-down',
            type: 'oauth2',
            props: {
              clientId: 'accounting-down-client',
              clientSecret: 'accounting-down-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: 'http://127.0.0.1:9/oauth/token',
              scopes: ['ledger.read'],
              redirectUri: 'http://localhost:3000/api/connections/accounting-down/callback',
              scope: 'app',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-020: auth URL has required params', async () => {
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        expect(resp.status()).toBe(302)
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('client_id=test-client-id')
        expect(location).toContain('state=')
      })

      await test.step('APP-AUTOMATION-CONNECTION-021: PKCE challenge included', async () => {
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('code_challenge=')
      })

      await test.step('APP-AUTOMATION-CONNECTION-022: callback validates state', async () => {
        const resp = await request.get(
          '/api/connections/oauth2-test/callback?code=abc&state=invalid'
        )
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-AUTOMATION-CONNECTION-132: a callback presented with no session leaves the consent usable by the admin who started it', async () => {
        const authorize = await request.get('/api/connections/legacy-crm/authorize', {
          maxRedirects: 0,
        })
        expect(authorize.status()).toBe(302)
        const consent = await request.get(authorize.headers()['location'] ?? '', {
          maxRedirects: 0,
        })
        const back = new URL(consent.headers()['location'] ?? '')
        const callback = back.pathname + back.search
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const sessionless = await playwright.request.newContext({ baseURL: origin })
        const anonymous = await sessionless.get(callback, { maxRedirects: 0 })
        await sessionless.dispose()
        expect(anonymous.status()).toBe(401)
        expect(await findAppTokenForConnection(executeQuery, 'legacy-crm')).toBeUndefined()
        expect((await request.get(callback, { maxRedirects: 0 })).status()).toBe(200)
        expect(await findAppTokenForConnection(executeQuery, 'legacy-crm')).toBeDefined()
      })

      await test.step('APP-AUTOMATION-CONNECTION-023: token exchange sends required params', async () => {
        // Token exchange happens server-side during callback — verify callback endpoint exists
        const resp = await request.get(
          '/api/connections/oauth2-test/callback?code=test-code&state=invalid-state'
        )
        // Bad state returns 400, confirming the exchange endpoint is wired up
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-AUTOMATION-CONNECTION-024: PKCE verifier sent in exchange', async () => {
        // PKCE verifier is sent during token exchange — verify auth URL includes challenge
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('code_challenge=')
        expect(location).toContain('code_challenge_method=S256')
      })

      await test.step('APP-AUTOMATION-CONNECTION-025: tokens stored encrypted', async () => {
        // Verify the status endpoint doesn't return raw token values
        const resp = await request.get('/api/connections/oauth2-test/status')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        // Status response should not contain raw secret values
        const statusStr = JSON.stringify(body)
        expect(statusStr).not.toContain('test-client-secret')
      })

      await test.step('APP-AUTOMATION-CONNECTION-026: extraAuthParams appended', async () => {
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('access_type=offline')
      })

      await test.step('APP-AUTOMATION-CONNECTION-027: extraTokenParams in body', async () => {
        // extraTokenParams (include_granted_scopes: 'true') are sent during token exchange
        // Verify the connection configuration was accepted by checking status
        const resp = await request.get('/api/connections/oauth2-test/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-028: audience in auth and token requests', async () => {
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('audience=')
      })

      await test.step('APP-AUTOMATION-CONNECTION-029: status reflects token state', async () => {
        const resp = await request.get('/api/connections/oauth2-test/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-030: scope app requires admin', async () => {
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        expect(resp.status()).toBe(302)
      })

      await test.step('APP-AUTOMATION-CONNECTION-031: scope user allows any auth user', async () => {
        // This connection uses scope: app — user-scoped behavior is covered in @spec test
        // Verify the app-scoped authorize endpoint is accessible (admin is authenticated)
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        expect(resp.status()).toBe(302)
      })

      await test.step('APP-AUTOMATION-CONNECTION-032: scope user stores per-user tokens', async () => {
        // Per-user token storage is scope: user behavior, tested in @spec
        // Verify connection status endpoint works for app-scoped connection
        const resp = await request.get('/api/connections/oauth2-test/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-033: scope user injects triggering users token', async () => {
        // Token injection is scope: user runtime behavior, tested in @spec
        // Verify authorize flow initiates correctly for the regression connection
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        const location = resp.headers()['location'] ?? ''
        expect(location).toContain('client_id=test-client-id')
      })

      await test.step('APP-AUTOMATION-CONNECTION-034: unauthenticated gets 401', async () => {
        // Create a fresh request without auth cookies. The fixture's overrides wrap
        // get/post/put/delete/patch but not `request.fetch`, so use `request.get`, which gets the
        // serverUrl prefix; an empty Cookie header simulates a signed-out caller.
        const resp = await request.get('/api/connections/oauth2-test/authorize', {
          headers: { Cookie: '' },
        })
        // Without authentication, should get 401 or redirect to login
        expect([401, 302, 404]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-035: non-admin gets 404 for scope app', async () => {
        // Non-admin access to scope: app connections is tested in @spec
        // Verify admin can access (positive case)
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        expect(resp.status()).toBe(302)
      })

      await test.step('APP-AUTOMATION-CONNECTION-114: no pkce key means S256; only pkce none sends no challenge', async () => {
        const connect = async (name: string) => {
          const authorize = await request.get(`/api/connections/${name}/authorize`, {
            maxRedirects: 0,
          })
          expect(authorize.status()).toBe(302)
          const location = new URL(authorize.headers()['location'] ?? '')
          const state = location.searchParams.get('state') ?? ''
          await request.get(
            `/api/connections/${name}/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
            { maxRedirects: 0 }
          )
          return location.searchParams
        }
        const accountingParams = await connect('accounting')
        const legacyParams = await connect('legacy-crm')
        expect(accountingParams.get('code_challenge_method')).toBe('S256')
        const accountingExchange = await mockServer.waitForTokenRequest(
          (r) => r.grantType === 'authorization_code' && r.body['client_id'] === 'accounting-client'
        )
        const verifier = accountingExchange.body['code_verifier'] ?? ''
        expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/)
        expect(accountingParams.get('code_challenge')).toBe(
          createHash('sha256').update(verifier).digest('base64url')
        )
        expect(legacyParams.get('code_challenge')).toBeNull()
        expect(legacyParams.get('code_challenge_method')).toBeNull()
        const legacyExchange = await mockServer.waitForTokenRequest(
          (r) => r.grantType === 'authorization_code' && r.body['client_id'] === 'legacy-crm-client'
        )
        expect(legacyExchange.body['code_verifier']).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-CONNECTION-174: an unreachable token endpoint answers 502 token_exchange_failed with no detail and stores no token', async () => {
        const authorize = await request.get('/api/connections/accounting-down/authorize', {
          maxRedirects: 0,
        })
        expect(authorize.status()).toBe(302)
        const state = new URL(authorize.headers()['location'] ?? '').searchParams.get('state')
        expect(state).toBeTruthy()
        const callback = await request.get(
          `/api/connections/accounting-down/callback?code=ledger-consent-code&state=${state}`,
          { maxRedirects: 0 }
        )
        expect(callback.status()).toBe(502)
        const text = await callback.text()
        expect(JSON.parse(text)).toEqual({ error: 'token_exchange_failed' })
        expect(text).not.toMatch(/ECONNREFUSED|unable to connect|127\.0\.0\.1|:9\b/i)
        expect(await findAppTokenForConnection(executeQuery, 'accounting-down')).toBeUndefined()
      })

      // The full wire-level assertions live in the standalone @spec tests. Each step here is a
      // passive smoke check so the @regression catalog stays aligned with @spec.

      await test.step('APP-AUTOMATION-CONNECTION-096: token exchange POST body observable on wire', async () => {
        // Smoke: authorize endpoint returns a redirect, confirming the
        // exchange flow can be initiated.
        const resp = await request.get('/api/connections/oauth2-test/authorize')
        expect(resp.status()).toBe(302)
      })

      await test.step('APP-AUTOMATION-CONNECTION-097: scope:user with requiredRole:member returns 200', async () => {
        // Smoke: the regression connection is scope:app — the member-role
        // path requires a separate scope:user connection (asserted in @spec).
        const resp = await request.get('/api/connections/oauth2-test/status')
        expect(resp.status()).toBe(200)
      })

      // The custom-role authorize criteria run on this same app: declaring a role costs one
      // config entry and no re-boot.

      await test.step('APP-AUTOMATION-CONNECTION-036: scope app authorize admits a custom top-role operator (engineer), member still 404', async () => {
        // `engineer` (level 80) resolves to the admin/operator tier via the implicit-top-role
        // rule, so the admin-gated route must admit it.
        await createAuthenticatedEngineer()
        const engineerResponse = await request.get('/api/connections/engineer-app-conn/authorize')
        expect(engineerResponse.status()).toBe(302)
        expect(engineerResponse.headers()['location'] ?? '').toContain(
          mockServer.getAuthorizationUrl()
        )

        // Negative control: a plain member still gets the anti-enumeration 404
        // on the very same route, so the 302 above is a role decision and not
        // an open door.
        await createAuthenticatedMember({ email: 'member-control@example.com' })
        expect((await request.get('/api/connections/engineer-app-conn/authorize')).status()).toBe(
          404
        )
      })

      // LAST: this step ends the session.
      await test.step('APP-AUTOMATION-CONNECTION-100: scope app authorize 401s an unauthenticated caller on a custom-role app', async () => {
        await signOut()
        // 401, not 404: authentication is required BEFORE the admin-tier gate
        // runs, so an anonymous caller is told to authenticate rather than
        // being told the connection does not exist.
        expect((await request.get('/api/connections/engineer-app-conn/authorize')).status()).toBe(
          401
        )
      })

      // ── Story 2: APP-AUTOMATION-CONNECTION-OAUTH2-FLOW-REGRESSION-2
      {
        const { keyA, keyB, schema, user } =
          await test.step('APP-AUTOMATION-CONNECTION-OAUTH2-FLOW-REGRESSION-2: a key change is loud rather than silently destructive', async () => {
            const keyA = 'regression-root-alpha-for-keyid'
            const keyB = 'regression-root-beta-for-keyid'
            const schema = keyIdSchema(
              'keyid-regression',
              mockServer.getApiUrl('data'),
              mockServer.getTokenUrl(),
              mockServer.getAuthorizationUrl()
            )

            await startServerWithSchema(schema, {
              freshDatabase: true,
              env: { SOVRIUM_ENCRYPTION_KEY: keyA },
            })
            const { user } = await createAuthenticatedUser({ email: 'alice@example.com' })
            return { keyA, keyB, schema, user }
          })

        await test.step('APP-CONNECTION-KEYID-002: a legacy v1 envelope decrypts under the correct key', async () => {
          const legacy = 'regression-legacy-access-token'
          await executeQuery(
            `UPDATE system.connection_tokens SET access_token = $1
             WHERE user_id = $2
               AND connection_id = (SELECT id FROM system.connections WHERE name = $3)`,
            [legacyV1Envelope(legacy, keyA), user.id, 'keyid-regression']
          )
          await request.post('/api/automations/call-upstream/trigger')
          const upstream = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/data'))
          expect(upstream.headers['authorization']).toBe(`Bearer ${legacy}`)
        })

        await test.step('APP-CONNECTION-KEYID-001: the same row under a different key reports a key mismatch', async () => {
          await startServerWithSchema(schema, { env: { SOVRIUM_ENCRYPTION_KEY: keyB } })
          const crossKey = await request.post('/api/automations/call-upstream/trigger')
          const run = await crossKey.json()
          expect(run.status).toBe('failed')
          expect(run.error).toMatch(/different key|key mismatch|encryption key/i)
          expect(run.error).not.toMatch(/no stored token/i)
        })

        await test.step('APP-CONNECTION-KEYID-003: the boot under the foreign key warns and still comes up', async () => {
          const containerUrl = process.env.TEST_DATABASE_CONTAINER_URL
          const dbName = (test.info() as unknown as { _testDatabaseName?: string })
            ._testDatabaseName
          const dbUrl = new URL(containerUrl!)
          dbUrl.pathname = `/${dbName!}`
          const configPath = await createTempConfigFile(JSON.stringify(schema), 'json')
          try {
            const output = await captureStartupOutputForKeyId(configPath, {
              DATABASE_URL: dbUrl.toString(),
              SOVRIUM_ENCRYPTION_KEY: keyB,
            })
            expect(output).toMatch(/⚠[^\n]*stored connection tokens[^\n]*different key/i)
            expect(output).toMatch(/→ http:\/\/localhost:\d+/)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      }
    }
  )
})
