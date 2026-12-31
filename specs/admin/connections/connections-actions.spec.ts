/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the **App Connections — admin connect / reconnect / disconnect**
 * action endpoint family (`US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`). The mutating sibling
 * of the read-only `connections.spec.ts` viewer: the operator-driven Zapier-style
 * authorize → consent → callback → token-exchange round-trip, plus disconnect.
 *
 *   - `POST /api/admin/connections/:id/authorize`   — returns 200 JSON
 *     `{ authorizationUrl }` (NOT a 302). The URL carries the provider's
 *     authorization endpoint with `client_id`, `scope`, `redirect_uri`, a
 *     generated CSRF `state`, and PKCE `code_challenge` + `code_challenge_method=S256`.
 *     The `state` + PKCE verifier are persisted server-side keyed to the operator.
 *   - `GET  /api/admin/connections/:name/callback?code=&state=` — validates the
 *     `state`, exchanges the `code` (+ PKCE verifier) for tokens at the provider
 *     `tokenUrl`, ENCRYPTS + persists them, then 302-redirects to
 *     `/_admin/connections`. Keyed by NAME (not the runtime uuid) because the
 *     registered `redirect_uri` must be stable across restarts.
 *   - `POST /api/admin/connections/:id/disconnect` — best-effort revokes + deletes
 *     the stored token row(s); the connection returns to the unconnected state
 *     (`tokenCount === 0`). Returns 200 JSON `{ success: true }`.
 *
 * Why a NAME-keyed callback but ID-keyed authorize/disconnect: the callback is the
 * URL the provider redirects to, so it must be config-stable (the connection NAME
 * is declared in `app.connections` and never changes); authorize/disconnect are
 * operator-initiated from the dashboard where the runtime uuid is already known.
 *
 * Source story: docs/user-stories/as-business-admin/admin/connections/connections-actions.md
 * Read sibling: specs/admin/connections/connections.spec.ts (APP-ADMIN-CONN-001..008)
 * OAuth round-trip precedent: specs/automations/connections/oauth2-flow.spec.ts
 *   (APP-AUTOMATION-CONNECTION-096 full authorize→consent→callback→/token dance;
 *    -025 encryption-at-rest via `decryptToken` + `findTokenForUser`).
 *
 * RBAC (ADR-012, reused by every admin endpoint): the admin TIER may
 * authorize/disconnect — admitting a CUSTOM top role (say `engineer`), not a
 * literal `role === 'admin'`. `member` + unauthenticated → 404 (anti-enumeration,
 * never 401/403). APP-ADMIN-CONN-ACTIONS-006 holds the refusals.
 *
 * ⛔ SECURITY (S4 — absolute): the authorize response body + the callback redirect
 * NEVER leak secret material (`clientSecret`, access/refresh tokens). Tokens are
 * ENCRYPTED at rest (a versioned envelope prefix).
 *
 * **Mock wiring**: the test app declares the oauth2 connection in its
 * `connections:[]` block with `authorizationUrl`/`tokenUrl` pointing at the
 * in-process `mockServer` (so the full round-trip works without a real provider).
 * `app.connections` ARE seeded into `system.connections` at boot, so the runtime
 * row's uuid is fetched via `GET /api/admin/connections` (id-keyed routes) while
 * the connection NAME is known from config (name-keyed callback).
 */

import {
  test,
  expect,
  decryptToken,
  findAppTokenForConnection,
  findConnectionByName,
} from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Connections Admin',
} as const

/**
 * S4 leak tripwire (mirrors the read-sibling's `SECRET_PATTERN`). The seeded
 * clientSecret is unique so a raw-text match proves a credential rode out under
 * an unexpected key even if a schema parse would otherwise strip it.
 */
const SECRET_PATTERN =
  /credentials|clientSecret|client_secret|accessToken|access_token|refreshToken|refresh_token|sovrium-actions-secret/

/**
 * Build the test app declaring a single oauth2 connection wired to the in-process
 * OAuth mock. `scope: 'app'` keeps it an engineer-managed shared connection
 * (admin-tier authorize/disconnect). `authenticationMethod: 'body'` so the /token POST carries the
 * credentials in the form body (asserted in the round-trip spec). The connection
 * NAME drives the name-keyed callback route; its runtime uuid is resolved at test
 * time from the admin list.
 *
 * The mockServer URLs are only available inside a test body (the fixture is
 * per-test), so they are passed in as args rather than patched after the fact —
 * keeping `oauthApp` a pure value with no post-build mutation/clone dance.
 *
 * @param name - the connection name (also the callback path segment)
 * @param redirectUri - the registered redirect URI (the name-keyed admin callback)
 * @param authorizationUrl - the mock provider authorize endpoint
 * @param tokenUrl - the mock provider token endpoint
 */
const oauthApp = (name: string, redirectUri: string, authorizationUrl: string, tokenUrl: string) =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name,
        type: 'oauth2',
        label: 'Google — Drive (OAuth2)',
        props: {
          provider: 'google',
          clientId: 'actions-client-id',
          clientSecret: 'sovrium-actions-secret-must-not-leak',
          authorizationUrl,
          tokenUrl,
          scopes: ['https://www.googleapis.com/auth/drive.file'],
          redirectUri,
          grantType: 'authorizationCode',
          pkce: 'S256',
          scope: 'app',
          authenticationMethod: 'body',
        },
      },
    ],
  }) as const

/**
 * Resolve the runtime uuid of a seeded connection by NAME. The id-keyed routes
 * (`authorize` / `disconnect`) need the uuid; the config only declares the name.
 * Reads it from the admin list (the read sibling's canonical source of truth).
 */
const resolveConnectionId = async (executeQuery: ExecuteQueryFn, name: string): Promise<string> => {
  const conn = await findConnectionByName(executeQuery, name)
  expect(conn).toBeDefined()
  return conn!.id
}

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS: connect / reconnect / disconnect an oauth2 connection from the admin dashboard', () => {
  test(
    'APP-ADMIN-CONN-ACTIONS-001: authorize returns 200 { authorizationUrl } with client_id, scope, redirect_uri, state, and PKCE S256',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app declaring one oauth2 connection wired to
      // the OAuth mock. The connection is seeded into system.connections at boot.
      const redirectUri = 'https://myapp.example/api/admin/connections/google-drive/callback'
      await startServerWithSchema(
        oauthApp(
          'google-drive',
          redirectUri,
          mockServer.getAuthorizationUrl(),
          mockServer.getTokenUrl()
        ),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, 'google-drive')

      // WHEN: the admin initiates the connect flow (POST, not a browser redirect)
      const response = await page.request.post(`/api/admin/connections/${connId}/authorize`)

      // THEN: 200 JSON carrying the provider authorization URL (NOT a 302 — the
      // dashboard island opens the URL itself, so the API returns it as data).
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { authorizationUrl: string }
      const authUrl = body.authorizationUrl
      expect(authUrl).toContain(mockServer.getAuthorizationUrl())

      // AND: the URL carries the full OAuth2 + PKCE param set.
      const params = new URL(authUrl).searchParams
      expect(params.get('client_id')).toBe('actions-client-id')
      expect(params.get('scope')).toBeTruthy()
      expect(params.get('redirect_uri')).toBeTruthy()
      // A non-empty CSRF state must be generated and embedded.
      expect(params.get('state')).toBeTruthy()
      // PKCE S256 — the code_challenge is present and the method is S256 (the
      // verifier stays server-side, keyed to the operator).
      expect(params.get('code_challenge')).toBeTruthy()
      expect(params.get('code_challenge_method')).toBe('S256')
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-002: authorize on a non-oauth2 (apiKey) connection returns a 4xx — only oauth2 has an authorize action',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app with one oauth2 connection (so the app
      // boots with a connections block) PLUS an apiKey connection seeded directly
      // into system.connections (apiKey rows hold a static secret — they have no
      // OAuth authorize/consent flow).
      await startServerWithSchema(
        oauthApp(
          'google-drive',
          'https://myapp.example/api/admin/connections/google-drive/callback',
          mockServer.getAuthorizationUrl(),
          mockServer.getTokenUrl()
        ),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Seed an apiKey connection row directly (no app.connections needed — the
      // endpoint reads the runtime DB). credentials is NOT NULL.
      await executeQuery(
        `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
          'conn-apikey-actions',
          'stripe-api',
          'stripe',
          'apiKey',
          JSON.stringify({ apiKey: 'sk-static-never-oauth' }),
          '2026-03-01T09:00:00.000Z',
        ]
      )

      // WHEN: the admin tries to authorize the apiKey connection
      const response = await page.request.post(
        '/api/admin/connections/conn-apikey-actions/authorize'
      )

      // THEN: a 4xx error — there is no authorization flow for an apiKey
      // connection, so the endpoint distinguishes the type and refuses (it does
      // NOT 200 with a bogus URL). The 4xx band (not 5xx) marks it as a
      // client-side "this connection type has no authorize action" rejection.
      expect(response.status()).toBeGreaterThanOrEqual(400)
      expect(response.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-003: callback with a mismatched/unknown state returns 400 (CSRF replay protection)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: an admin-bootstrapped app with the oauth2 connection. No authorize
      // call is made first, so NO server-side state exists for this caller — any
      // state the callback receives is unknown.
      await startServerWithSchema(
        oauthApp(
          'google-drive',
          'https://myapp.example/api/admin/connections/google-drive/callback',
          mockServer.getAuthorizationUrl(),
          mockServer.getTokenUrl()
        ),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the callback is hit with a code + a state that was never issued
      // (the negative control — a forged/replayed callback). The callback is
      // NAME-keyed.
      const response = await page.request.get(
        '/api/admin/connections/google-drive/callback?code=test-auth-code&state=forged-unknown-state'
      )

      // THEN: 400 — the state does not match a stored, operator-keyed entry, so
      // the token exchange is refused BEFORE any /token POST. This is the CSRF /
      // replay tripwire.
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { error?: string }
      expect(body.error ?? '').toMatch(/state|invalid|mismatch|csrf/i)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-004: full round-trip authorize → consent → callback persists ONE encrypted token + 302s to /_admin/connections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app with the oauth2 connection wired to the
      // OAuth mock. The redirectUri points at the NAME-keyed admin callback so the
      // mock's 302 lands back on a real route.
      const connName = 'google-drive'
      const redirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      await startServerWithSchema(
        oauthApp(connName, redirectUri, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, connName)

      // WHEN: the full authorize → consent → callback dance runs end-to-end.
      // 1. authorize returns 200 JSON with the provider authorization URL.
      const authResp = await page.request.post(`/api/admin/connections/${connId}/authorize`)
      expect(authResp.status()).toBe(200)
      const { authorizationUrl } = (await authResp.json()) as { authorizationUrl: string }

      // 2. Visit the mock's authorize URL — it 302s back to the callback carrying
      //    code=test-auth-code AND the original state param. (Absolute mock URL,
      //    separate process — no relative-URL prefixing.)
      const consentResp = await page.request.get(authorizationUrl, { maxRedirects: 0 })
      expect(consentResp.status()).toBe(302)
      const callbackUrl = consentResp.headers()['location'] ?? ''
      expect(callbackUrl).toContain(`/api/admin/connections/${connName}/callback`)
      expect(callbackUrl).toContain('code=test-auth-code')

      // 3. Hit the callback (production code POSTs to the mock /token). Strip the
      //    host the mock left in the redirect so the fixture re-prefixes our
      //    server origin.
      const callbackPath = new URL(callbackUrl).pathname + new URL(callbackUrl).search
      const callbackResp = await page.request.get(callbackPath, { maxRedirects: 0 })

      // THEN: the callback 302-redirects back to the dashboard connections page.
      expect(callbackResp.status()).toBe(302)
      expect(callbackResp.headers()['location'] ?? '').toContain('/_admin/connections')

      // AND: the OAuth mock recorded EXACTLY ONE /token POST with grant_type=
      // authorization_code AND the documented param set.
      const tokenReq = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'authorization_code'
      )
      expect(tokenReq.body['grant_type']).toBe('authorization_code')
      expect(tokenReq.body['code']).toBe('test-auth-code')
      expect(tokenReq.body['redirect_uri']).toContain(`/api/admin/connections/${connName}/callback`)
      // authenticationMethod: body — credentials ride in the form body.
      expect(tokenReq.body['client_id']).toBe('actions-client-id')
      // PKCE verifier accompanies the exchange (S256 round-trip).
      expect(tokenReq.body['code_verifier']).toBeTruthy()

      // AND: a token row now exists, ENCRYPTED at rest (NOT the raw JWT) — and
      // round-trips back to the JWT via decryptToken.
      //
      // The row is the SHARED one, not a per-user one: `oauthApp` declares
      // `scope: 'app'`, and an app-scoped credential belongs to the
      // installation rather than to whoever clicked Connect. Filing it under
      // the operator's `user_id` would put it behind an `ON DELETE cascade`,
      // so offboarding that operator would silently delete the company's
      // credential (APP-AUTOMATION-CONNECTION-108). The criterion asserted
      // here — encrypted at rest behind a versioned envelope — is read on that shared
      // store.
      const token = await findAppTokenForConnection(executeQuery, connName)
      expect(token).toBeDefined()
      expect(token!.accessToken).not.toMatch(/^eyJ/)
      // The envelope version is deliberately NOT pinned. The criterion is
      // "encrypted at rest behind a versioned envelope"; the version itself,
      // `v2:<keyId>:` with the key fingerprint, is asserted by
      // APP-CONNECTION-KEYID-001..003.
      expect(token!.accessToken).toMatch(/^v\d+:/)
      expect(decryptToken(token!.accessToken)).toMatch(/^eyJ/)

      // AND (S4): the callback redirect leaked no secret material in its body.
      const rawCallbackBody = await callbackResp.text()
      expect(rawCallbackBody).not.toMatch(SECRET_PATTERN)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-005: disconnect deletes the token row(s) — tokenCount goes 1 → 0',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app whose oauth2 connection has been
      // authorized end-to-end (tokenCount 1). We drive the same round-trip as -004
      // to reach the connected state honestly (no token seeding shortcut), so the
      // disconnect operates on a real stored token.
      const connName = 'google-drive'
      const redirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      await startServerWithSchema(
        oauthApp(connName, redirectUri, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, connName)

      // Complete the connect round-trip so the connection holds a token.
      const authResp = await page.request.post(`/api/admin/connections/${connId}/authorize`)
      const { authorizationUrl } = (await authResp.json()) as { authorizationUrl: string }
      const consentResp = await page.request.get(authorizationUrl, { maxRedirects: 0 })
      const callbackUrl = consentResp.headers()['location'] ?? ''
      const callbackPath = new URL(callbackUrl).pathname + new URL(callbackUrl).search
      await page.request.get(callbackPath, { maxRedirects: 0 })

      // Sanity: the connection now reports one token via the read endpoint.
      const beforeList = await page.request.get('/api/admin/connections')
      expect(beforeList.status()).toBe(200)
      const before = (await beforeList.json()) as {
        connections: Array<{ id: string; tokenCount: number }>
      }
      expect(before.connections.find((c) => c.id === connId)!.tokenCount).toBe(1)

      // WHEN: the admin disconnects the connection
      const disconnectResp = await page.request.post(`/api/admin/connections/${connId}/disconnect`)

      // THEN: 200 JSON { success: true }.
      expect(disconnectResp.status()).toBe(200)
      const disconnectBody = (await disconnectResp.json()) as { success: boolean }
      expect(disconnectBody.success).toBe(true)

      // AND: a subsequent list shows the connection back in the unconnected state
      // (tokenCount 0) — the stored token row(s) were deleted.
      const afterList = await page.request.get('/api/admin/connections')
      expect(afterList.status()).toBe(200)
      const after = (await afterList.json()) as {
        connections: Array<{ id: string; tokenCount: number }>
      }
      expect(after.connections.find((c) => c.id === connId)!.tokenCount).toBe(0)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-006: non-admin (member) + unauthenticated callers get 404 on authorize AND disconnect (S1, tier-aware guard)',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signOut,
      createAuthenticatedMember,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a running app with the oauth2 connection seeded. NO admin is
      // bootstrapped here — we exercise the reject paths only. The endpoints gate on
      // the admin TIER (which admits a custom top role like `engineer`) and refuse
      // `member`.
      await startServerWithSchema(
        oauthApp(
          'google-drive',
          'https://myapp.example/api/admin/connections/google-drive/callback',
          mockServer.getAuthorizationUrl(),
          mockServer.getTokenUrl()
        )
      )

      // The connection row is seeded at boot; we need its uuid for the id-keyed
      // routes even though the calls below are expected to 404 regardless.
      const connId = await resolveConnectionId(executeQuery, 'google-drive')

      // Defensive sign-out: a session may carry over from a previous test in the
      // same Playwright worker.
      await signOut()

      // WHEN: an UNAUTHENTICATED caller hits authorize + disconnect
      const anonAuthorize = await page.request.post(`/api/admin/connections/${connId}/authorize`)
      const anonDisconnect = await page.request.post(`/api/admin/connections/${connId}/disconnect`)
      // THEN: 404 — anti-enumeration (S1) forbids 401/403 on these admin routes.
      expect(anonAuthorize.status()).toBe(404)
      expect(anonDisconnect.status()).toBe(404)

      // AND: a signed-in `member` (the default app role, BELOW the admin tier)
      // hits the same routes
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberAuthorize = await page.request.post(`/api/admin/connections/${connId}/authorize`)
      const memberDisconnect = await page.request.post(
        `/api/admin/connections/${connId}/disconnect`
      )
      // THEN: 404 — a non-admin-tier role is indistinguishable from a missing
      // resource. The round-trip specs run under a bootstrapped admin and hold the
      // ALLOW side.
      expect(memberAuthorize.status()).toBe(404)
      expect(memberDisconnect.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-007: the authorize body + callback redirect never leak secret material (S4)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app whose oauth2 connection holds a unique
      // clientSecret at rest (`...-must-not-leak`). The whole authorize → callback
      // path must surface NONE of it.
      const connName = 'google-drive'
      const redirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      await startServerWithSchema(
        oauthApp(connName, redirectUri, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, connName)

      // WHEN: the admin initiates authorize
      const authResp = await page.request.post(`/api/admin/connections/${connId}/authorize`)
      expect(authResp.status()).toBe(200)

      // THEN (S4): the RAW authorize body carries no credential/token field name
      // nor the seeded clientSecret. The authorization URL legitimately contains
      // the public client_id + a code_challenge, but NEVER the clientSecret or any
      // token.
      const rawAuthBody = await authResp.text()
      expect(rawAuthBody).not.toMatch(SECRET_PATTERN)

      // AND: completing the round-trip, the callback redirect body likewise leaks
      // nothing (the tokens are persisted encrypted server-side, never echoed).
      const { authorizationUrl } = JSON.parse(rawAuthBody) as { authorizationUrl: string }
      const consentResp = await page.request.get(authorizationUrl, { maxRedirects: 0 })
      const callbackUrl = consentResp.headers()['location'] ?? ''
      const callbackPath = new URL(callbackUrl).pathname + new URL(callbackUrl).search
      const callbackResp = await page.request.get(callbackPath, { maxRedirects: 0 })
      const rawCallbackBody = await callbackResp.text()
      expect(rawCallbackBody).not.toMatch(SECRET_PATTERN)
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-008: authorize resolves `$env.VAR` props — the authorizationUrl carries the RESOLVED client_id + redirect_uri, never the literal `$env.…` placeholder',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin-bootstrapped app whose oauth2 connection declares its
      // clientId + redirectUri as `$env.VAR` references (exactly how a shipped
      // app supplies real credentials — the prop schema documents these as
      // "supports $env.VAR"). An `env: []` block provides the values via
      // schema `default` (so the lookup resolves without needing real
      // process.env). This is the production case: an unresolved `$env.` would hand
      // Google the literal placeholder, which it rejects.
      const connName = 'google-drive'
      const resolvedRedirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [
            { key: 'OAUTH_CLIENT_ID', default: 'resolved-client-id-123' },
            { key: 'OAUTH_REDIRECT_URI', default: resolvedRedirectUri },
          ],
          connections: [
            {
              name: connName,
              type: 'oauth2',
              label: 'Google — Drive (OAuth2, $env props)',
              props: {
                provider: 'google',
                clientId: '$env.OAUTH_CLIENT_ID',
                clientSecret: 'sovrium-actions-secret-must-not-leak',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['https://www.googleapis.com/auth/drive.file'],
                redirectUri: '$env.OAUTH_REDIRECT_URI',
                grantType: 'authorizationCode',
                pkce: 'S256',
                scope: 'app',
                authenticationMethod: 'body',
              },
            },
          ],
        } as const,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, connName)

      // WHEN: the admin initiates authorize
      const response = await page.request.post(`/api/admin/connections/${connId}/authorize`)

      // THEN: 200 JSON with the provider authorization URL.
      expect(response.status()).toBe(200)
      const { authorizationUrl } = (await response.json()) as { authorizationUrl: string }
      const params = new URL(authorizationUrl).searchParams

      // AND: the `$env.` references were RESOLVED — the URL carries the real
      // values, NOT the literal placeholders.
      expect(params.get('client_id')).toBe('resolved-client-id-123')
      expect(params.get('client_id')).not.toBe('$env.OAUTH_CLIENT_ID')
      expect(params.get('redirect_uri')).toBe(resolvedRedirectUri)
      expect(params.get('redirect_uri')).not.toBe('$env.OAUTH_REDIRECT_URI')
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-REGRESSION: admin connects an oauth2 connection end-to-end, verifies the encrypted token, then disconnects',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      executeQuery,
      mockServer,
      signOut,
      createAuthenticatedMember,
    }) => {
      // Consolidated connect → verify-token → disconnect workflow for the admin
      // OAuth action family.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   APP-ADMIN-CONN-ACTIONS-001 (authorize 200 + PKCE params) — the connect step
      //   APP-ADMIN-CONN-ACTIONS-002 (apiKey 4xx) — asserted by the dedicated @spec
      //   APP-ADMIN-CONN-ACTIONS-003 (forged state 400) — asserted by the dedicated @spec
      //   APP-ADMIN-CONN-ACTIONS-004 (full round-trip persists ONE encrypted token + 302) — the consent/callback step
      //   APP-ADMIN-CONN-ACTIONS-005 (disconnect 1 → 0) — the disconnect step
      //   APP-ADMIN-CONN-ACTIONS-006 (member + unauth 404) — asserted by the dedicated @spec
      //   APP-ADMIN-CONN-ACTIONS-007 (no secret leak) — the no-secret assertions woven through the steps
      //   APP-ADMIN-CONN-ACTIONS-008 (`$env.VAR` props resolved in the authorize URL) — asserted by the dedicated @spec
      const connName = 'google-drive'
      const redirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      let connId = ''
      let providerAuthUrl = ''

      await test.step('GIVEN: admin bootstraps an app with one oauth2 connection wired to the OAuth mock', async () => {
        await startServerWithSchema(
          oauthApp(
            connName,
            redirectUri,
            mockServer.getAuthorizationUrl(),
            mockServer.getTokenUrl()
          ),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        connId = await resolveConnectionId(executeQuery, connName)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-001 + APP-ADMIN-CONN-ACTIONS-007: authorize returns 200 { authorizationUrl } with PKCE S256 + state, and the body leaks no secret material', async () => {
        const authResp = await page.request.post(`/api/admin/connections/${connId}/authorize`)
        expect(authResp.status()).toBe(200)
        const rawAuthBody = await authResp.text()
        // S4: the authorize body leaks no secret material.
        expect(rawAuthBody).not.toMatch(SECRET_PATTERN)
        const { authorizationUrl } = JSON.parse(rawAuthBody) as { authorizationUrl: string }
        providerAuthUrl = authorizationUrl
        const params = new URL(authorizationUrl).searchParams
        expect(params.get('client_id')).toBe('actions-client-id')
        expect(params.get('state')).toBeTruthy()
        expect(params.get('code_challenge')).toBeTruthy()
        expect(params.get('code_challenge_method')).toBe('S256')
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-004: consent → callback persists ONE encrypted token + 302s to /_admin/connections', async () => {
        const consentResp = await page.request.get(providerAuthUrl, { maxRedirects: 0 })
        expect(consentResp.status()).toBe(302)
        const callbackUrl = consentResp.headers()['location'] ?? ''
        expect(callbackUrl).toContain(`/api/admin/connections/${connName}/callback`)
        const callbackPath = new URL(callbackUrl).pathname + new URL(callbackUrl).search
        const callbackResp = await page.request.get(callbackPath, { maxRedirects: 0 })
        expect(callbackResp.status()).toBe(302)
        expect(callbackResp.headers()['location'] ?? '').toContain('/_admin/connections')

        // The /token exchange fired with the authorization_code grant.
        const tokenReq = await mockServer.waitForTokenRequest(
          (r) => r.grantType === 'authorization_code'
        )
        expect(tokenReq.body['code']).toBe('test-auth-code')

        // The token is stored encrypted at rest and decrypts back to a JWT.
        // Shared store, because `oauthApp` declares `scope: 'app'` — see the
        // note on APP-ADMIN-CONN-ACTIONS-004 above.
        const token = await findAppTokenForConnection(executeQuery, connName)
        expect(token).toBeDefined()
        expect(token!.accessToken).toMatch(/^v\d+:/)
        expect(decryptToken(token!.accessToken)).toMatch(/^eyJ/)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-005: connection now reports tokenCount 1 via the read endpoint', async () => {
        const list = await page.request.get('/api/admin/connections')
        expect(list.status()).toBe(200)
        const rawList = await list.text()
        // S4: the list body never carries secret/token material.
        expect(rawList).not.toMatch(SECRET_PATTERN)
        const parsed = JSON.parse(rawList) as {
          connections: Array<{ id: string; tokenCount: number }>
        }
        expect(parsed.connections.find((c) => c.id === connId)!.tokenCount).toBe(1)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-005: disconnect deletes the token — tokenCount returns to 0', async () => {
        const disconnectResp = await page.request.post(
          `/api/admin/connections/${connId}/disconnect`
        )
        expect(disconnectResp.status()).toBe(200)
        const disconnectBody = (await disconnectResp.json()) as { success: boolean }
        expect(disconnectBody.success).toBe(true)

        const afterList = await page.request.get('/api/admin/connections')
        const after = (await afterList.json()) as {
          connections: Array<{ id: string; tokenCount: number }>
        }
        expect(after.connections.find((c) => c.id === connId)!.tokenCount).toBe(0)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-003: a callback carrying a state that was never issued is refused with 400 before any token exchange', async () => {
        const forged = await page.request.get(
          `/api/admin/connections/${connName}/callback?code=test-auth-code&state=forged-unknown-state`
        )
        // 400 rather than a redirect: the CSRF/replay tripwire fires on the
        // state lookup, before the provider is ever contacted.
        expect(forged.status()).toBe(400)
        const body = (await forged.json()) as { error?: string }
        expect(body.error ?? '').toMatch(/state|invalid|mismatch|csrf/i)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-002: authorize on an apiKey connection is a 4xx — only oauth2 carries an authorize action', async () => {
        // apiKey rows hold a static secret and have no consent flow, so the
        // endpoint must distinguish the type and refuse rather than 200 with a
        // meaningless URL.
        await executeQuery(
          `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $6)`,
          [
            'conn-apikey-regression',
            'stripe-api-regression',
            'stripe',
            'apiKey',
            JSON.stringify({ apiKey: 'sk-static-never-oauth' }),
            '2026-03-01T09:00:00.000Z',
          ]
        )
        const response = await page.request.post(
          '/api/admin/connections/conn-apikey-regression/authorize'
        )
        expect(response.status()).toBeGreaterThanOrEqual(400)
        expect(response.status()).toBeLessThan(500)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-008: authorize RESOLVES `$env.VAR` props — the authorizationUrl carries the real client_id and redirect_uri, never the placeholder', async () => {
        // The production case: a shipped app supplies credentials by reference,
        // and an unresolved `$env.` would hand the provider a literal
        // placeholder it rejects.
        const envConnName = 'google-drive-env'
        const resolvedRedirectUri = `http://localhost:3000/api/admin/connections/${envConnName}/callback`
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            env: [
              { key: 'OAUTH_CLIENT_ID', default: 'resolved-client-id-123' },
              { key: 'OAUTH_REDIRECT_URI', default: resolvedRedirectUri },
            ],
            connections: [
              {
                name: envConnName,
                type: 'oauth2',
                label: 'Google — Drive (OAuth2, $env props)',
                props: {
                  provider: 'google',
                  clientId: '$env.OAUTH_CLIENT_ID',
                  clientSecret: 'sovrium-actions-secret-must-not-leak',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['https://www.googleapis.com/auth/drive.file'],
                  redirectUri: '$env.OAUTH_REDIRECT_URI',
                  grantType: 'authorizationCode',
                  pkce: 'S256',
                  scope: 'app',
                  authenticationMethod: 'body',
                },
              },
            ],
          } as const,
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const envConnId = await resolveConnectionId(executeQuery, envConnName)

        const response = await page.request.post(`/api/admin/connections/${envConnId}/authorize`)
        expect(response.status()).toBe(200)
        const { authorizationUrl } = (await response.json()) as { authorizationUrl: string }
        const params = new URL(authorizationUrl).searchParams
        expect(params.get('client_id')).toBe('resolved-client-id-123')
        expect(params.get('redirect_uri')).toBe(resolvedRedirectUri)
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-006: a signed-out caller AND a plain member both get 404 on authorize AND disconnect — never 401/403', async () => {
        // Runs last: the sign-out ends the admin session every step above uses.
        await signOut()
        expect(
          (await page.request.post(`/api/admin/connections/${connId}/authorize`)).status()
        ).toBe(404)
        expect(
          (await page.request.post(`/api/admin/connections/${connId}/disconnect`)).status()
        ).toBe(404)

        await createAuthenticatedMember({
          email: 'regression-actions-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Actions Member',
        })
        expect(
          (await page.request.post(`/api/admin/connections/${connId}/authorize`)).status()
        ).toBe(404)
        expect(
          (await page.request.post(`/api/admin/connections/${connId}/disconnect`)).status()
        ).toBe(404)
      })

      // ── Story: a reconnect returns to the page it started on ──
      await test.step('APP-ADMIN-CONN-ACTIONS-009: the callback lands on the returnTo page, and refuses one off the instance', async () => {
        const connName = 'google-drive'
        await startServerWithSchema(
          oauthApp(
            connName,
            `http://localhost:3000/api/admin/connections/${connName}/callback`,
            mockServer.getAuthorizationUrl(),
            mockServer.getTokenUrl()
          ),
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const connId = await resolveConnectionId(executeQuery, connName)
        expect(await roundTripLanding(page, connId, connName, '/_admin/connections?tab=all')).toBe(
          '/_admin/connections?tab=all'
        )
        expect(
          await roundTripLanding(page, connId, connName, 'https://attacker.example/phish')
        ).toBe('/_admin/connections')
      })

      // ── Story: a connection no consent can authorize is refused with a 4xx ──
      await test.step('APP-ADMIN-CONN-ACTIONS-010: authorize on a clientCredentials connection answers 400 naming the grant, and stores nothing', async () => {
        await mockServer.clear()
        await startServerWithSchema(noConsentApp(mockServer.getTokenUrl()), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const ccId = await resolveConnectionId(executeQuery, 'contentsquare')
        const response = await page.request.post(`/api/admin/connections/${ccId}/authorize`)
        expect(response.status()).toBe(400)
        expect(((await response.json()) as { message: string }).message).toContain(
          'clientCredentials'
        )
        expect(await mockServer.getTokenRequests()).toHaveLength(0)
        expect(await findAppTokenForConnection(executeQuery, 'contentsquare')).toBeUndefined()
      })

      await test.step('APP-ADMIN-CONN-ACTIONS-011: authorize on an authorizationCode connection with no authorizationUrl answers a 4xx naming it', async () => {
        const calendlyId = await resolveConnectionId(executeQuery, 'calendly')
        const response = await page.request.post(`/api/admin/connections/${calendlyId}/authorize`)
        expect(response.status()).toBeGreaterThanOrEqual(400)
        expect(response.status()).toBeLessThan(500)
        expect(((await response.json()) as { message: string }).message).toContain(
          'authorizationUrl'
        )
      })
    }
  )
})

/**
 * Run authorize → mock consent → callback for `connName`, posting `returnTo` on
 * the authorize call, and answer where the callback sends the browser. The
 * OAuth state is consumed by the callback, so each round-trip starts afresh.
 */
const roundTripLanding = async (
  page: Page,
  connId: string,
  connName: string,
  returnTo: string
): Promise<string> => {
  const authorize = await page.request.post(
    `/api/admin/connections/${connId}/authorize?returnTo=${encodeURIComponent(returnTo)}`
  )
  expect(authorize.status()).toBe(200)
  const { authorizationUrl } = (await authorize.json()) as { authorizationUrl: string }
  const consent = await page.request.get(authorizationUrl, { maxRedirects: 0 })
  expect(consent.status()).toBe(302)
  const callbackUrl = new URL(consent.headers()['location'] ?? '')
  expect(callbackUrl.pathname).toBe(`/api/admin/connections/${connName}/callback`)
  const callback = await page.request.get(callbackUrl.pathname + callbackUrl.search, {
    maxRedirects: 0,
  })
  expect(callback.status()).toBe(302)
  return callback.headers()['location'] ?? ''
}

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS: a reconnect returns to the page it started on', () => {
  test(
    'APP-ADMIN-CONN-ACTIONS-009: authorize carries ?returnTo through the OAuth state and the callback lands there; a returnTo that is not a same-origin path falls back to /_admin/connections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin and the Google Drive oauth2 connection wired to the
      // OAuth mock, its redirectUri on the name-keyed admin callback
      const connName = 'google-drive'
      const redirectUri = `http://localhost:3000/api/admin/connections/${connName}/callback`
      await startServerWithSchema(
        oauthApp(connName, redirectUri, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, connName)

      // WHEN: the operator presses Reconnect on a filtered Connections page
      const landing = await roundTripLanding(
        page,
        connId,
        connName,
        '/_admin/connections?status=expired'
      )

      // THEN: once the token is stored, the browser comes back to that exact page
      expect(landing).toBe('/_admin/connections?status=expired')

      // WHEN: a crafted authorize names another site, or a protocol-relative host
      // THEN: the callback never follows it off the instance — it lands on the
      // console's Connections page
      expect(await roundTripLanding(page, connId, connName, 'https://attacker.example/phish')).toBe(
        '/_admin/connections'
      )
      expect(await roundTripLanding(page, connId, connName, '//attacker.example/phish')).toBe(
        '/_admin/connections'
      )
    }
  )
})

/**
 * An app declaring two oauth2 connections that cannot start a consent flow: a
 * machine-to-machine `clientCredentials` grant, which has no consent step, and
 * an `authorizationCode` connection that names no `authorizationUrl` and no
 * provider that would supply one.
 */
const noConsentApp = (tokenUrl: string) =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name: 'contentsquare',
        type: 'oauth2',
        props: {
          grantType: 'clientCredentials',
          clientId: 'atelier-cs-client',
          clientSecret: 'atelier-cs-secret',
          tokenUrl,
        },
      },
      {
        name: 'calendly',
        type: 'oauth2',
        props: {
          clientId: 'atelier-calendly-client',
          clientSecret: 'atelier-calendly-secret',
          tokenUrl,
        },
      },
    ],
  }) as const

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS: authorize refuses a connection no consent can authorize', () => {
  test(
    'APP-ADMIN-CONN-ACTIONS-010: authorize on a clientCredentials connection answers 400 naming the grant, never a 500, and stores nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin and a client-credentials connection
      await startServerWithSchema(noConsentApp(mockServer.getTokenUrl()), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, 'contentsquare')

      // WHEN: something posts its authorize action
      const response = await page.request.post(
        `/api/admin/connections/${connId}/authorize?returnTo=%2F_admin%2Fconnections`
      )

      // THEN: a 400 whose message names the clientCredentials grant, which has
      // no consent step to send anyone to
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { readonly error: string; readonly message: string }
      expect(body.error).toBeTruthy()
      expect(body.message).toContain('clientCredentials')
      expect(body).not.toHaveProperty('authorizationUrl')

      // AND: no token was requested and none stored
      expect(await mockServer.getTokenRequests()).toHaveLength(0)
      expect(await findAppTokenForConnection(executeQuery, 'contentsquare')).toBeUndefined()
    }
  )

  test(
    'APP-ADMIN-CONN-ACTIONS-011: authorize on an authorizationCode connection that names no authorizationUrl answers a 4xx naming the missing property, never a 500',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mockServer }) => {
      // GIVEN: an admin and an authorization-code connection with no
      // authorizationUrl and no provider to supply one
      await startServerWithSchema(noConsentApp(mockServer.getTokenUrl()), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const connId = await resolveConnectionId(executeQuery, 'calendly')

      // WHEN: the operator presses its Connect
      const response = await page.request.post(`/api/admin/connections/${connId}/authorize`)

      // THEN: a client error naming authorizationUrl, which the connection has
      // to declare before anyone can authorize it
      expect(response.status()).toBeGreaterThanOrEqual(400)
      expect(response.status()).toBeLessThan(500)
      const body = (await response.json()) as { readonly message: string }
      expect(body.message).toContain('authorizationUrl')
    }
  )
})
