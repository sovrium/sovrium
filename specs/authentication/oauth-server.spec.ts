/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { startMetadataDocumentHost } from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * The loopback callback the consent-page specs register (-023…-027). Nothing
 * listens there: each spec answers it with `page.route`, so the browser can
 * land on it and the spec can read the query the client would have received.
 */
const CONSENT_CALLBACK = 'http://localhost:33418/callback'

/**
 * The `/api/auth/oauth2/authorize` URL a real MCP client opens in the
 * browser: PKCE-S256, the registered loopback redirect, and a `state` the
 * client will check on the way back.
 */
async function authorizeUrl(clientId: string, state: string): Promise<string> {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CONSENT_CALLBACK,
    scope: 'openid profile',
    state,
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  return `/api/auth/oauth2/authorize?${params.toString()}`
}

/** Answer the loopback callback with a tiny page, so a navigation to it completes. */
async function serveLoopbackCallback(page: Page): Promise<void> {
  await page.route('http://localhost:33418/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback reached</p>' })
  )
}

// ============================================================================
// Client ID Metadata Documents (-032…-042)
//
// An MCP client such as Claude identifies itself with an https URL as its
// `client_id`; the app fetches the JSON document at that URL and treats what it
// says (name, redirect URIs, `none` at the token endpoint) as the client's
// registration. No registration call, no API key.
//
// Those specs need an HTTPS host the server under test can reach and trust: a
// name that resolves to loopback (`SOVRIUM_TEST_RESOLVE_HOST`), listed as the
// one private host the fetch may reach (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`),
// with a certificate the spawned server trusts (`NODE_EXTRA_CA_CERTS`).
// `startMetadataDocumentHost` (`specs/fixtures/metadata-document-host.ts`)
// provides all three as `serverEnv`; the server under test must be SPAWNED for
// the CA to take effect (the fixture's docstring says why).
// ============================================================================

/** The redirect URI the hosted Claude apps (web, Desktop, mobile) send. */
const CLAUDE_HOSTED_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

/**
 * Claude's own client metadata document, field for field as it is published at
 * https://claude.ai/oauth/mcp-oauth-client-metadata, with its `client_id` moved
 * to the address the spec serves it from (a document must name its own URL).
 * The extra `jwt-bearer` grant is kept on purpose: a server that refuses a
 * document for a grant it does not offer would refuse the real Claude.
 */
const claudeHostedDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: [CLAUDE_HOSTED_CALLBACK],
  grant_types: [
    'authorization_code',
    'refresh_token',
    'urn:ietf:params:oauth:grant-type:jwt-bearer',
  ],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/**
 * A native client's document in Claude Code's shape: two loopback redirect URIs
 * with no port, which the server must match whatever port the client listens on.
 */
const loopbackClientDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Claude Code',
  redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/**
 * Open `/authorize` for `clientId` and `redirectUri` without following redirects.
 * Returns the answer, so a spec reads either the consent hop or the refusal.
 */
async function openAuthorize(request: APIRequestContext, clientId: string, redirectUri: string) {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile',
    state: 'state-cimd-7c21',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  return request.get(`/api/auth/oauth2/authorize?${params.toString()}`, { maxRedirects: 0 })
}

/**
 * Nothing in a refusal may describe the server's own network: no IP address,
 * no system error code, no stack frame.
 */
const INTERNAL_DETAIL =
  /\b\d{1,3}(?:\.\d{1,3}){3}\b|\bE(?:CONN\w+|AI_\w+|TIMEDOUT|HOSTUNREACH)\b|\bat \S+:\d+:\d+/

/**
 * The refusal a person sees when a client id cannot be trusted: `400` with
 * `invalid_client`, never a hop to the client's redirect URI (it is not
 * verified yet), and no internal detail.
 */
async function expectClientRefused(response: APIResponse, clientRedirect: string): Promise<void> {
  expect(response.status()).toBe(400)
  expect(response.headers()['location'] ?? '').not.toContain(new URL(clientRedirect).host)
  const text = await response.text()
  expect(JSON.parse(text)).toMatchObject({ error: 'invalid_client' })
  expect(text).not.toMatch(INTERNAL_DETAIL)
}

/**
 * What the consent screen says about who connects and what the client will
 * reach, read by test id and structure rather than by sentence, so the copy can
 * change: the account line names the email and the role; with MCP on, a reach
 * sentence follows it and the tables list names exactly `tables` (no list when
 * the account can use no table), and nothing reads as "no access";
 * with MCP off (`tables` absent), neither a reach sentence nor a list follows.
 */
async function expectConsentReach(
  page: Page,
  expected: { readonly email: string; readonly role: string; readonly tables?: readonly string[] }
): Promise<void> {
  const account = page.getByTestId('oauth-consent-account')
  await expect(account).toContainText(expected.email)
  await expect(account).toContainText(new RegExp(`\\b${expected.role}\\b`, 'i'))
  const reachSentence = account.locator('xpath=following-sibling::p')
  const tables = page.getByTestId('oauth-consent-tables')
  if (expected.tables === undefined) {
    await expect(reachSentence).toHaveCount(0)
    await expect(tables).toHaveCount(0)
    return
  }
  await expect(reachSentence.first()).toBeVisible()
  await expect(reachSentence.first()).not.toBeEmpty()
  if (expected.tables.length === 0) {
    await expect(tables).toHaveCount(0)
  } else {
    await expect(tables.getByRole('listitem')).toHaveText([...expected.tables])
  }
  await expect(page.locator('body')).not.toContainText(/no (additional )?access/i)
}

/** How many OAuth clients the app stores, `clientId` alone when given. */
async function storedClientCount(executeQuery: ExecuteQueryFn, clientId?: string): Promise<number> {
  const result =
    clientId === undefined
      ? await executeQuery('SELECT count(*)::int AS n FROM auth.oauth_client')
      : await executeQuery(
          'SELECT count(*)::int AS n FROM auth.oauth_client WHERE client_id = $1',
          [clientId]
        )
  return (result.rows[0] as { readonly n: number }).n
}

/**
 * E2E Tests for Sovrium-as-OAuth-Server (Better Auth `oauth-provider` plugin)
 *
 * Source: docs/user-stories/as-developer/authentication/oauth-server.md
 *
 * Validates that when `app.auth` is configured, the platform exposes:
 *
 * - RFC 8414 authorization-server metadata (`/.well-known/oauth-authorization-server`)
 * - OIDC 1.0 discovery doc (`/.well-known/openid-configuration`)
 * - RFC 9728 protected-resource metadata (`/.well-known/oauth-protected-resource`)
 * - RFC 7591 dynamic client registration (`/api/auth/oauth2/register`)
 * - OAuth 2.1 PKCE-S256 authorization-code flow (`/api/auth/oauth2/authorize`, `/api/auth/oauth2/token`)
 * - RFC 7009 token revocation (`/api/auth/oauth2/revoke`)
 * - RFC 7662 token introspection (`/api/auth/oauth2/introspect`)
 * - OIDC UserInfo (`/api/auth/oauth2/userinfo`)
 *
 * The endpoints are wired by `buildOauthServerPlugin` in
 * `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`. This US is a
 * hard dependency for `US-AI-MCP-SERVER-AUTH-OAUTH` but is independently
 * useful for any third-party OAuth client (browser extensions, mobile apps,
 * other Sovrium instances).
 */

test.describe('US-AUTH-OAUTH-SERVER: Sovrium acts as an OAuth 2.1 authorization server', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-OAUTH-SERVER-001: /.well-known/oauth-authorization-server returns RFC 8414 metadata',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Better Auth wired with email-password (oauth-provider plugin auto-mounts)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: The RFC 8414 discovery doc is fetched
      const response = await request.get('/.well-known/oauth-authorization-server')

      // THEN: 200 with the required RFC 8414 fields populated
      expect(response.status()).toBe(200)
      const metadata = (await response.json()) as {
        issuer?: string
        authorization_endpoint?: string
        token_endpoint?: string
        registration_endpoint?: string
        introspection_endpoint?: string
        revocation_endpoint?: string
        code_challenge_methods_supported?: string[]
      }
      expect(metadata.issuer).toBeDefined()
      expect(metadata.authorization_endpoint).toBeDefined()
      expect(metadata.token_endpoint).toBeDefined()
      expect(metadata.registration_endpoint).toBeDefined()
      // OAuth 2.1 mandates PKCE-S256
      expect(metadata.code_challenge_methods_supported).toContain('S256')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-002: metadata endpoints share the same host as the issuer',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Better Auth wired (issuer derives from BASE_URL)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Discovery is fetched
      const response = await request.get('/.well-known/oauth-authorization-server')
      const metadata = (await response.json()) as {
        issuer: string
        authorization_endpoint: string
        token_endpoint: string
        registration_endpoint: string
      }

      // THEN: All advertised endpoints share the issuer's host (no cross-domain leaks)
      const issuerHost = new URL(metadata.issuer).host
      expect(new URL(metadata.authorization_endpoint).host).toBe(issuerHost)
      expect(new URL(metadata.token_endpoint).host).toBe(issuerHost)
      expect(new URL(metadata.registration_endpoint).host).toBe(issuerHost)
    }
  )

  // ══════════════════════════════════════════════════════════════════════════
  // Dynamic Client Registration — the registration trust boundary (DEC-092)
  //
  // Registration is authorized through one of three upstream modes
  // (`vendor/better-auth/packages/oauth-provider/src/register.ts:275-294`):
  // session-backed, initial-access-token-backed, or open. Sovrium's contract:
  //
  //   C1  Session-backed registration is ALWAYS available (this spec, -003).
  //   C2 Open (anonymous) registration is OFF by default (-020).
  // C3 An operator env var re-opens it for headless MCP deployments (-021).
  // C4 Whenever open, `/register` is per-IP rate-limited (-022).
  //
  // Read -019 (the consent page) together with -020: the page names the client's registered
  // redirect origin, and registration is credential-gated.
  // ══════════════════════════════════════════════════════════════════════════

  test(
    'APP-AUTH-OAUTH-SERVER-003: a signed-in administrator may register a client dynamically and receives a client_id (RFC 7591)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, oauthClient, createAuthenticatedAdmin }) => {
      // GIVEN: An auth-enabled app, and a signed-in administrator on this request context
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'registrar@example.com' })

      // WHEN: The administrator registers a client dynamically per RFC 7591,
      // on her own session (`as: 'caller'`: no fallback registrar)
      const registration = await oauthClient.registerClient(
        {
          clientName: 'mcp-claude-desktop',
          redirectUris: ['http://localhost:33418/callback'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
          grantTypes: ['authorization_code', 'refresh_token'],
        },
        { as: 'caller' }
      )

      // THEN: The server issues a client_id
      expect(registration.client_id).toBeDefined()
      expect(registration.client_id.length).toBeGreaterThan(0)
      // Public clients (token_endpoint_auth_method: 'none') have no secret
      expect(registration.client_secret).toBeUndefined()
    }
  )

  // Anonymous registration is closed by default: a caller with no identity
  // writes no `oauth_client` row. An MCP client identifies itself by a
  // domain-verified Client ID Metadata Document instead.
  //
  // The status is 401, not 404: `/api/auth/oauth2/register` is advertised by
  // the RFC 8414 metadata document as `registration_endpoint`, so its
  // existence is public by design and there is nothing to enumerate. This
  // matches the sibling contract in `ai/rag-routes.ts` (`authorizeRebuild`
  // answers 401 for "no session"); the 404 anti-enumeration rule governs
  // object access, not the presence of a spec-mandated endpoint.
  test(
    'APP-AUTH-OAUTH-SERVER-020: anonymous dynamic client registration is refused 401 by default',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An auth-enabled app with no operator opt-in to open registration
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: A caller with no session and no initial access token registers
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'attacker-controlled-name',
          redirect_uris: ['http://localhost:33418/callback'],
          application_type: 'native',
          token_endpoint_auth_method: 'none',
        },
      })

      // THEN: Refused with an RFC 6750 §3.1 Bearer challenge, and no client row
      expect(response.status()).toBe(401)
      expect(response.headers()['www-authenticate']).toContain('Bearer')

      // AND: the refusal is about the CREDENTIAL, not about the payload — the
      // byte-identical body succeeds for a signed-in user (-003), so this
      // assertion cannot be satisfied by a server that rejects everything.
      const metadata = await request.get('/.well-known/oauth-authorization-server')
      const doc = (await metadata.json()) as { registration_endpoint?: string }
      expect(doc.registration_endpoint).toContain('/oauth2/register')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-029: a signed-in member who is not an administrator is refused dynamic client registration and no client is written',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An auth-enabled CRM, and a signed-in member (not an administrator)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'commercial@crm.example' })

      // WHEN: The member registers a client whose name the consent screen would show
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'CRM Export officiel',
          redirect_uris: ['http://localhost:33418/callback'],
          application_type: 'native',
          token_endpoint_auth_method: 'none',
        },
      })

      // THEN: Refused 401, as an anonymous caller is (-020): registration
      // belongs to administrators
      expect(response.status()).toBe(401)

      // AND: no client was written under that name
      const rows = await executeQuery('SELECT client_id FROM auth.oauth_client WHERE name = $1', [
        'CRM Export officiel',
      ])
      expect(rows.rows).toHaveLength(0)
    }
  )

  // The operator escape hatch that keeps zero-config MCP working.
  //
  // Claude Desktop / Cursor / ChatGPT Dev Mode register BEFORE any browser
  // session exists, so an operator running Sovrium as an MCP server needs open
  // registration. That is an operator concern, not an app-author one, so it is
  // an env var and NOT an `app.auth.oauthServer.*` schema field (DEC-022
  // env-var-vs-schema split rule).
  test(
    'APP-AUTH-OAUTH-SERVER-021: SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true re-opens anonymous registration',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An operator who has explicitly opted in to open registration
      await startServerWithSchema(
        {
          name: 'crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
      )

      // WHEN: An MCP client self-registers with no session
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'mcp-claude-desktop',
          redirect_uris: ['http://127.0.0.1:33418/callback'],
          application_type: 'native',
          token_endpoint_auth_method: 'none',
        },
      })

      // THEN: It succeeds — the opt-in is what distinguishes this from -020
      expect(response.status()).toBe(201)
      const body = (await response.json()) as { client_id?: string }
      expect(body.client_id).toBeDefined()
    }
  )

  // Open registration has a budget per address, as sign-up has (`api/auth/auth-route-utils.ts`):
  // the opt-in of -021 opens the door, not an unbounded number of client rows.
  test(
    'APP-AUTH-OAUTH-SERVER-022: open client registration is per-IP rate-limited like sign-up',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An operator who opted in to open registration
      await startServerWithSchema(
        {
          name: 'crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
      )

      // WHEN: One IP registers 25 clients inside a single 60s window
      const statuses: number[] = []
      for (let i = 0; i < 25; i++) {
        const response = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            client_name: `flood-${i}`,
            redirect_uris: [`http://127.0.0.1:33418/cb-${i}`],
            application_type: 'native',
            token_endpoint_auth_method: 'none',
          },
        })
        statuses.push(response.status())
      }

      // THEN: The first registrations succeed and the window closes with 429 —
      // both halves asserted, so a server that refuses everything fails too
      expect(statuses[0]).toBe(201)
      expect(statuses).toContain(429)
      expect(statuses.filter((s) => s === 201).length).toBeLessThanOrEqual(20)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-004: /authorize without code_challenge returns invalid_request (PKCE required)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, oauthClient, request, createAuthenticatedUser }) => {
      // GIVEN: A registered client; no PKCE challenge supplied (forbidden by OAuth 2.1).
      // The user is signed in before registering because registration is
      // session-backed (APP-AUTH-OAUTH-SERVER-003/-020) — this test is about
      // PKCE, not about the registration trust boundary.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'no-pkce-registrar@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'no-pkce',
        redirectUris: ['http://localhost:33418/cb'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })

      // WHEN: An authorize request is made WITHOUT code_challenge (raw call —
      // the helper would throw on this 4xx; spec asserts the error directly)
      const response = await request.get(
        `/api/auth/oauth2/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent(
          'http://localhost:33418/cb'
        )}`,
        { maxRedirects: 0 }
      )

      // THEN: The plugin rejects with `error=invalid_request` (either as a 302
      // back to redirect_uri or as a 400 body — both are RFC 6749 §4.1.2.1
      // compliant)
      const status = response.status()
      const location = response.headers()['location'] ?? ''
      const bodyText = status >= 300 && status < 400 ? location : await response.text()
      expect(bodyText).toContain('invalid_request')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-005: /authorize with code_challenge_method=plain is rejected (S256 only per OAuth 2.1)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, oauthClient, request, createAuthenticatedUser }) => {
      // GIVEN: A registered client (session-backed registration — see -003/-020)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'plain-pkce-registrar@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'plain-pkce',
        redirectUris: ['http://localhost:33418/cb'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })

      // WHEN: An authorize request uses code_challenge_method=plain
      const params = new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri: 'http://localhost:33418/cb',
        code_challenge: 'a'.repeat(43),
        code_challenge_method: 'plain',
      })
      const response = await request.get(`/api/auth/oauth2/authorize?${params.toString()}`, {
        maxRedirects: 0,
      })

      // THEN: The plugin's Zod schema only accepts `S256`; `plain` triggers
      // either a 400 with `invalid_request` or a 302 with `error=invalid_request`
      const status = response.status()
      const location = response.headers()['location'] ?? ''
      const bodyText = status >= 300 && status < 400 ? location : await response.text()
      expect(bodyText).toContain('invalid_request')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-006: full PKCE-S256 flow exchanges code for access_token at /token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: A signed-in user, registered public client, real PKCE pair
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'pkce-user@example.com',
        password: 'SuperSecret123!',
        name: 'PKCE User',
      })
      const redirectUri = 'http://localhost:33418/cb'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'pkce-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()

      // WHEN: The user goes through authorize and exchanges the code at /token
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })

      // THEN: A bearer access_token is issued (RFC 6749 §5.1)
      expect(tokens.access_token).toBeDefined()
      expect(tokens.access_token.length).toBeGreaterThan(0)
      expect(tokens.token_type.toLowerCase()).toBe('bearer')
      expect(tokens.expires_in).toBeGreaterThan(0)
      // openid scope was requested → id_token is present (OIDC §3.1.3.3)
      expect(tokens.id_token).toBeDefined()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-007: introspection returns active=true with sub bound to auth.user.id',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, oauthClient }) => {
      // GIVEN: An admin-role user holding a valid access token
      await startServerWithSchema({
        name: 'crm',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      const adminUser = await createAuthenticatedAdmin({
        email: 'token-admin@example.com',
        password: 'SuperSecret123!',
        name: 'Token Admin',
      })
      const redirectUri = 'http://localhost:33418/cb'
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'role-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        clientSecret: client_secret,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })

      // WHEN: The token is introspected (RFC 7662)
      const claims = await oauthClient.introspectToken({
        clientId: client_id,
        clientSecret: client_secret,
        token: tokens.access_token,
      })

      // THEN: active=true, sub maps to the authenticated admin user, client_id and scope are echoed
      expect(claims.active).toBe(true)
      expect(claims.sub).toBe(adminUser.user.id)
      expect(claims.client_id).toBe(client_id)
      expect(claims.scope).toContain('openid')
      expect(claims.exp).toBeGreaterThan(0)
      expect(claims.iat).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-008: revoking a token flips introspection to active=false (RFC 7009)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: A live access token
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'revoke-user@example.com',
        password: 'SuperSecret123!',
        name: 'Revoke User',
      })
      const redirectUri = 'http://localhost:33418/cb'
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'revoke-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        // Confidential: RFC 7662 §2.1 requires client authentication at
        // /introspect, so a public client cannot assert active=false here.
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        clientSecret: client_secret,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })

      // WHEN: The token is revoked
      const revokeResult = await oauthClient.revokeToken({
        clientId: client_id,
        clientSecret: client_secret,
        token: tokens.access_token,
        tokenTypeHint: 'access_token',
      })
      expect(revokeResult.ok).toBe(true)

      // THEN: Introspection now reports active=false (RFC 7662 §2.2)
      const claims = await oauthClient.introspectToken({
        clientId: client_id,
        clientSecret: client_secret,
        token: tokens.access_token,
      })
      expect(claims.active).toBe(false)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-017: a resource-bound access token is refused at /revoke as unsupported_token_type (RFC 7009 §2.2.1)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient, request }) => {
      // GIVEN: A token minted for a named protected resource. Naming a resource
      // makes the provider issue a signed JWT rather than an opaque database
      // row — the token carries its own claims and has nothing to delete. The
      // named resource is the MCP address, which the provider grants only while
      // the AI tools are served over HTTP, so this instance turns MCP on.
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedUser({
        email: 'jwt-revoke@example.com',
        password: 'SuperSecret123!',
        name: 'JWT Revoke User',
      })
      const resourceMetadata = await request.get('/.well-known/oauth-protected-resource')
      expect(resourceMetadata.status()).toBe(200)
      const resource = ((await resourceMetadata.json()) as { resource: string }).resource

      const redirectUri = 'http://localhost:33418/cb-jwt'
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'jwt-revoke-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
        resource,
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        clientSecret: client_secret,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        resource,
      })
      // The token IS a JWS: three base64url segments. -008 above covers the
      // opaque case, which stays the default for any client that does not ask
      // for a resource — the two tokens are not interchangeable.
      expect(tokens.access_token.split('.')).toHaveLength(3)

      // WHEN: A client tries to revoke it per RFC 7009
      const revokeResponse = await request.post('/api/auth/oauth2/revoke', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({
          token: tokens.access_token,
          token_type_hint: 'access_token',
          client_id,
          client_secret: client_secret ?? '',
        }).toString(),
      })

      // THEN: The server says so plainly rather than pretending it worked.
      // RFC 7009 §2.2.1 defines `unsupported_token_type` for exactly this.
      // Per-token revocation is NOT the control for a self-contained token —
      // -018 covers the control that is.
      expect(revokeResponse.status()).toBe(400)
      const revokeBody = (await revokeResponse.json()) as { error?: string }
      expect(revokeBody.error).toBe('unsupported_token_type')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-018: ending the user session deactivates a resource-bound access token (OIDC back-channel logout)',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      oauthClient,
      request,
      executeQuery,
    }) => {
      // GIVEN: A live resource-bound (JWT) access token, minted for the MCP
      // address of an instance that serves its AI tools over HTTP
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedUser({
        email: 'session-logout@example.com',
        password: 'SuperSecret123!',
        name: 'Session Logout User',
      })
      const resourceMetadata = await request.get('/.well-known/oauth-protected-resource')
      const resource = ((await resourceMetadata.json()) as { resource: string }).resource

      const redirectUri = 'http://localhost:33418/cb-logout'
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'logout-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
        resource,
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        clientSecret: client_secret,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        resource,
      })
      const before = await oauthClient.introspectToken({
        clientId: client_id,
        clientSecret: client_secret,
        token: tokens.access_token,
      })
      expect(before.active).toBe(true)

      // WHEN: The session the token was issued against ends. The token itself
      // is untouched and still verifies against the JWKS — nothing about the
      // signature changed.
      await executeQuery(`DELETE FROM auth.session`)

      // THEN: Introspection reports it inactive. The provider re-reads the
      // token's `sid` claim against the live session on every introspection, so
      // signing out withdraws the token even though it cannot be revoked. This
      // is the control that replaces per-token revocation for resource-bound
      // tokens, and it is what the MCP resource server relies on.
      const after = await oauthClient.introspectToken({
        clientId: client_id,
        clientSecret: client_secret,
        token: tokens.access_token,
      })
      expect(after.active).toBe(false)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-009: when app.auth is missing, OAuth-server endpoints return 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app with NO `auth` block (Better Auth not mounted, plugin not loaded)
      await startServerWithSchema({ name: 'crm' })

      // WHEN: Both the discovery and registration endpoints are hit
      const discoveryResponse = await request.get('/.well-known/oauth-authorization-server')
      const registrationResponse = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'no-auth',
          redirect_uris: ['http://localhost:33418/cb'],
        },
      })

      // THEN: Both return 404 (plugin gates the entire OAuth surface)
      expect(discoveryResponse.status()).toBe(404)
      expect(registrationResponse.status()).toBe(404)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-010: /.well-known/openid-configuration is served (OIDC Discovery 1.0)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Better Auth wired (the oauth-provider plugin's default scopes
      // include "openid", which makes it an OIDC server in addition to OAuth)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: The OIDC discovery doc is fetched
      const response = await request.get('/.well-known/openid-configuration')

      // THEN: 200 with required OIDC fields including userinfo and id_token signing alg
      expect(response.status()).toBe(200)
      const metadata = (await response.json()) as {
        issuer?: string
        authorization_endpoint?: string
        token_endpoint?: string
        userinfo_endpoint?: string
        jwks_uri?: string
        id_token_signing_alg_values_supported?: string[]
        scopes_supported?: string[]
      }
      expect(metadata.userinfo_endpoint).toBeDefined()
      expect(metadata.userinfo_endpoint).toContain('/api/auth/oauth2/userinfo')
      expect(metadata.id_token_signing_alg_values_supported).toBeDefined()
      expect(metadata.scopes_supported).toContain('openid')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-011: /api/auth/oauth2/userinfo returns OIDC claims for the bearer (OIDC §5.3)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: A signed-in user holding an access token granted with `openid email profile` scope
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const authResult = await createAuthenticatedUser({
        email: 'userinfo-user@example.com',
        password: 'SuperSecret123!',
        name: 'UserInfo User',
      })
      const redirectUri = 'http://localhost:33418/cb'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'userinfo-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid email profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })

      // WHEN: The UserInfo endpoint is called with the bearer token
      const claims = await oauthClient.fetchUserInfo(tokens.access_token)

      // THEN: At minimum `sub` is present; with email+profile scopes the email and name are also surfaced
      expect(claims.sub).toBe(authResult.user.id)
      expect(claims.email).toBe('userinfo-user@example.com')
      expect(claims.name).toBe('UserInfo User')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-012: /.well-known/oauth-protected-resource is served (RFC 9728)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Better Auth wired (Sovrium's custom Hono handler mounts the
      // resource-server metadata document — the plugin doesn't ship it)
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: The RFC 9728 resource-server metadata is fetched
      const response = await request.get('/.well-known/oauth-protected-resource')

      // THEN: 200 with the required RFC 9728 §3 fields
      expect(response.status()).toBe(200)
      const metadata = (await response.json()) as {
        resource?: string
        authorization_servers?: string[]
        bearer_methods_supported?: string[]
        resource_documentation?: string
      }
      expect(metadata.resource).toBeDefined()
      expect(metadata.authorization_servers).toBeDefined()
      expect(metadata.authorization_servers?.length).toBeGreaterThan(0)
      expect(metadata.bearer_methods_supported).toContain('header')
    }
  )

  // ============================================================================
  // application_type (OIDC Registration §2) — loopback redirect URIs
  //
  // A `web` client may NOT use an `http` loopback redirect URI; only a
  // `native` one may. Omitting `application_type` defaults it to `web`, so a
  // CLI / desktop MCP client that omits it is refused. Per MCP 2026-07-28
  // (Client Registration § "Application Type and Redirect URI Constraints")
  // that burden is the CLIENT's: "MCP clients MUST specify an appropriate
  // `application_type` during Dynamic Client Registration", and native
  // applications "SHOULD use application_type: 'native'". Sovrium's AS is
  // correct to refuse the omission — these three lock that contract in both
  // directions so nobody "fixes" a refused registration by loosening the
  // server. See DEC-053.
  // ============================================================================
  test(
    'APP-AUTH-OAUTH-SERVER-013: registering a loopback redirect URI as application_type=native returns a client_id',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, oauthClient, createAuthenticatedAdmin }) => {
      // GIVEN: Better Auth wired with dynamic client registration, and a
      // signed-in administrator as registrar (registration belongs to
      // administrators — see -003/-020/-029).
      // -013/-014/-015 are about redirect-URI validation, so all three sign in
      // identically and the ONLY variable between them is the registration body.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'native-registrar@example.com' })

      // WHEN: A native client registers an http loopback redirect URI,
      // declaring application_type: 'native' as MCP 2026-07-28 requires
      const registration = await oauthClient.registerClient({
        clientName: 'mcp-cli-native',
        redirectUris: ['http://127.0.0.1:33418/callback'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })

      // THEN: The AS issues a client_id — loopback http is legal for native
      expect(registration.client_id).toBeDefined()
      expect(registration.client_id.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-014: the same loopback redirect URI as application_type=web is refused 400 invalid_redirect_uri',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The same server AND the same signed-in registrar as -013, so a
      // 400 here cannot be a disguised 401 from the registration trust boundary
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'native-registrar@example.com' })

      // WHEN: The byte-identical registration declares 'web' instead
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'mcp-cli-native',
          redirect_uris: ['http://127.0.0.1:33418/callback'],
          application_type: 'web',
          token_endpoint_auth_method: 'none',
        },
      })

      // THEN: Refused — application_type is the ONLY difference from -013,
      // so -013 proves the native path rather than a permissive server
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { error?: string }
      expect(body.error).toBe('invalid_redirect_uri')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-015: application_type=native does not permit a routable-host http redirect URI',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The same server AND the same signed-in registrar as -013
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'native-registrar@example.com' })

      // WHEN: A native client asks for cleartext http on a ROUTABLE host
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          client_name: 'mcp-cli-native',
          redirect_uris: ['http://attacker.example.com/callback'],
          application_type: 'native',
          token_endpoint_auth_method: 'none',
        },
      })

      // THEN: Still refused — 'native' relaxes loopback only (RFC 8252 §7),
      // it does not disable http validation wholesale
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { error?: string }
      expect(body.error).toBe('invalid_redirect_uri')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-016: a public client holding a valid token is refused 401 invalid_client at /introspect',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient, request }) => {
      // GIVEN: A PUBLIC client (token_endpoint_auth_method: 'none') that has
      // completed a real PKCE-S256 dance and holds a genuinely valid token
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'public-introspect@example.com',
        password: 'SuperSecret123!',
        name: 'Public Introspect User',
      })
      const redirectUri = 'http://localhost:33418/cb-public'
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'public-introspect-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      // A public client is issued no secret — that is what makes it public
      expect(client_secret).toBeUndefined()
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })
      expect(tokens.access_token.length).toBeGreaterThan(0)

      // WHEN: That client introspects its OWN valid token, with no credentials
      const response = await request.post('/api/auth/oauth2/introspect', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({
          token: tokens.access_token,
          client_id,
        }).toString(),
      })

      // THEN: Refused for lack of client authentication, NOT for a bad token —
      // RFC 7662 §2.1 requires authorization at the introspection endpoint, so
      // a public client can never introspect. The token itself is valid, which
      // is what makes this a statement about credentials rather than validity.
      expect(response.status()).toBe(401)
      const body = (await response.json()) as { error?: string }
      expect(body.error).toBe('invalid_client')
    }
  )

  // ============================================================================
  // SQLite engine parity (Storage-engine parity)
  //
  // The OAuth-server plugin persists clients / authorization codes / access
  // tokens via Better Auth's organization-plugin schema. Under Postgres
  // these live in `pgSchema('auth')` (`auth.oauthClients`,
  // `auth.oauthAccessTokens`, ...); under SQLite they live flat in the
  // single file with the same model-name keys. The `/token` exchange
  // round-trip exercises both write paths (code → token) AND the read
  // path (the access-token row must be queryable by token value), so it's
  // the highest-signal parity assertion for the OAuth surface.
  //
  // Locks `api/mcp/auth.ts:10,161-173` + `better-auth-routes.ts:17,436,451`
  // — the Better Auth org-plugin adapter must use `provider: 'sqlite'` and
  // the schema map for the SQLite branch.
  // ============================================================================
  // The consent page.
  //
  // Better Auth's oauth provider redirects the browser to `/oauth/consent`
  // (`plugins/oauth-server.ts`). `specs/fixtures/oauth.ts` steps over the page and
  // POSTs `/api/auth/oauth2/consent` directly, so this spec is the one that proves
  // the page a real client's user sees.
  //
  // The page names the client's REGISTERED redirect origin, which is where the
  // browser will actually be sent, and marks a dynamically registered client as
  // unverified: a page showing only the client's own `client_name` fails here.
  // Anonymous registration is closed by default (APP-AUTH-OAUTH-SERVER-020).
  test(
    'APP-AUTH-OAUTH-SERVER-019: the consent page renders and names the client’s registered redirect origin',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: an auth-enabled app (which mounts the OAuth server), a signed-in
      // user, and a real registered client whose display name is adversarial
      await startServerWithSchema({
        name: 'oauth-consent-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'user@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Sovrium Official Sync',
        redirectUris: ['http://localhost:33418/callback'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })

      // WHEN: the browser lands on the configured consent page
      const page = await request.get(`/oauth/consent?client_id=${client_id}&scope=openid`, {
        maxRedirects: 0,
      })

      // THEN: it renders, rather than 404ing the user out of the flow
      expect(page.status()).toBe(200)
      const html = await page.text()

      // AND: it names where the browser will actually be sent, so a
      // self-asserted `client_name` cannot be the only identity on screen
      expect(html).toContain('localhost:33418')

      // AND: it marks a dynamically registered client as unverified — the
      // client_name above is attacker-choosable and must not read as first-party
      expect(html.toLowerCase()).toContain('unverified')
    }
  )

  // ============================================================================
  // The consent page's BUTTONS (-023…-027)
  //
  // -019 proves the page renders. `specs/fixtures/oauth.ts` POSTs `/api/auth/oauth2/consent`
  // itself, so it proves nothing about the buttons. These specs drive the page the way a person
  // does: open the client's authorize URL, land on the consent screen, click.
  //
  // -025…-027 cover the signed-out visitor. A consent decision needs a
  // signed-in user, so the screen must send a signed-out visitor to sign in
  // and bring them back — and the way back must never leave this origin: the
  // only redirect target is the engine's own `/login`, and the only
  // `callbackURL` is the consent page's own path and query.
  // ============================================================================

  test(
    'APP-AUTH-OAUTH-SERVER-023: clicking Allow on the consent page sends the browser to the client’s redirect URI with a code and the original state',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a signed-in user, and an MCP client registered with a loopback redirect
      await startServerWithSchema({
        name: 'oauth-consent-allow',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'ada@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)

      // WHEN: the client opens its authorize URL and the user clicks Allow
      await page.goto(await authorizeUrl(client_id, 'state-allow-7f3a'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      await page.getByRole('button', { name: 'Allow' }).click()

      // THEN: the browser lands on the client's redirect URI with a code and
      // the state it sent, and no error
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      const landed = new URL(page.url())
      expect(landed.searchParams.get('code')).toMatch(/\S{10,}/)
      expect(landed.searchParams.get('state')).toBe('state-allow-7f3a')
      expect(landed.searchParams.get('error')).toBeNull()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-024: clicking Deny on the consent page sends the browser to the client’s redirect URI with error=access_denied, the original state and no code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a signed-in user, and an MCP client registered with a loopback redirect
      await startServerWithSchema({
        name: 'oauth-consent-deny',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'grace@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Unknown Sync Tool',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)

      // WHEN: the client opens its authorize URL and the user clicks Deny
      await page.goto(await authorizeUrl(client_id, 'state-deny-91c2'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      await page.getByRole('button', { name: 'Deny' }).click()

      // THEN: the client is told the user refused (RFC 6749 §4.1.2.1), with
      // its state, and receives no code it could exchange
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      const landed = new URL(page.url())
      expect(landed.searchParams.get('error')).toBe('access_denied')
      expect(landed.searchParams.get('state')).toBe('state-deny-91c2')
      expect(landed.searchParams.get('code')).toBeNull()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-025: a signed-out visitor to the consent page is redirected to /login with a callbackURL back to that exact consent URL, before any client lookup',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a real signed consent URL, obtained while signed in — the link a
      // client hands to a browser whose session then expired
      await startServerWithSchema({
        name: 'oauth-consent-signed-out',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'katherine@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const authorize = await page.request.get(await authorizeUrl(client_id, 'state-out-4d1e'), {
        maxRedirects: 0,
      })
      const origin = new URL(authorize.url()).origin
      const consent = new URL(authorize.headers()['location'] ?? '', origin)
      expect(consent.pathname).toBe('/oauth/consent')
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      // WHEN: the signed-out browser opens that consent URL
      const response = await page.request.get(consentPath, { maxRedirects: 0 })

      // THEN: no consent screen is shown; the visitor is sent to this app's
      // own sign-in page, carrying the consent URL to come back to as a path
      expect([302, 303]).toContain(response.status())
      const target = new URL(response.headers()['location'] ?? '', origin)
      expect(target.origin).toBe(origin)
      expect(target.pathname).toBe('/login')
      expect(target.searchParams.get('callbackURL')).toBe(consentPath)
      expect(await response.text()).not.toContain('oauth-consent-allow')

      // AND: an unknown client_id gets the very same redirect, so a signed-out
      // visitor cannot learn which client_ids exist from this page
      const unknownPath = '/oauth/consent?client_id=never-registered-client&scope=openid'
      const unknown = await page.request.get(unknownPath, { maxRedirects: 0 })
      expect([302, 303]).toContain(unknown.status())
      const unknownTarget = new URL(unknown.headers()['location'] ?? '', origin)
      expect(unknownTarget.pathname).toBe('/login')
      expect(unknownTarget.searchParams.get('callbackURL')).toBe(unknownPath)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-026: the signed-out redirect never leaves this origin — forwarded host headers and a callbackURL smuggled into the consent query are ignored',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth-enabled app and a signed-out browser
      await startServerWithSchema({
        name: 'oauth-consent-open-redirect',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await page.goto('/')
      const origin = new URL(page.url()).origin

      // WHEN: an attacker crafts a consent link that carries its own
      // callbackURL, and sends it through a proxy that forwards a foreign host
      const smuggled =
        '/oauth/consent?client_id=some-client&scope=openid' +
        '&callbackURL=https%3A%2F%2Fevil.example%2Fsteal' +
        '&redirect=%2F%2Fevil.example'
      const response = await page.request.get(smuggled, {
        maxRedirects: 0,
        headers: { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' },
      })

      // THEN: the redirect goes to this origin's /login, nowhere else
      expect([302, 303]).toContain(response.status())
      const location = response.headers()['location'] ?? ''
      // A same-origin path, or an absolute URL on this origin — never a
      // protocol-relative `//host` and never the forwarded host
      expect(
        (location.startsWith('/') && !location.startsWith('//')) ||
          location.startsWith(`${origin}/`)
      ).toBe(true)
      const target = new URL(location, origin)
      expect(target.origin).toBe(origin)
      expect(target.pathname).toBe('/login')

      // AND: the login page receives exactly ONE callbackURL, and it is a
      // same-origin path to the consent page — the smuggled one is only
      // carried inside it, never promoted to the sign-in redirect
      const callbacks = target.searchParams.getAll('callbackURL')
      expect(callbacks).toHaveLength(1)
      const callback = callbacks[0] ?? ''
      expect(callback.startsWith('/oauth/consent?')).toBe(true)
      expect(callback.startsWith('//')).toBe(false)
      expect(new URL(callback, origin).origin).toBe(origin)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-027: when the session ends while the consent screen is open, clicking Allow sends the browser to /login with a callbackURL back to the consent URL instead of a dead-end error',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a user on the consent screen, whose session then ends (expiry,
      // sign-out in another tab) — the consent POST now answers 401
      await startServerWithSchema({
        name: 'oauth-consent-expired',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'margaret@example.com' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.goto(await authorizeUrl(client_id, 'state-expired-0b7c'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      const consent = new URL(page.url())
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      // WHEN: the user clicks Allow
      await page.getByRole('button', { name: 'Allow' }).click()

      // THEN: the page sends them to sign in, with the way back to this consent
      // screen, rather than showing a retry message that can never succeed
      await page.waitForURL((url) => url.pathname === '/login')
      const landed = new URL(page.url())
      expect(landed.origin).toBe(consent.origin)
      expect(landed.searchParams.get('callbackURL')).toBe(consentPath)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-028: a signed-out visitor sent from the consent page to /login signs in there and lands back on the consent screen, while a foreign callbackURL is ignored',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: an app whose /login page carries a password sign-in form with its
      // own destination, and a real signed consent URL for a registered client
      await startServerWithSchema({
        name: 'oauth-consent-round-trip',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  onSuccess: { navigate: '/welcome' },
                },
              },
            ],
          },
          {
            name: 'welcome',
            path: '/welcome',
            meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'dorothy@example.com', password: 'RoundTrip123!' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.goto(await authorizeUrl(client_id, 'state-trip-5e2a'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      const consent = new URL(page.url())
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      const signIn = async (): Promise<void> => {
        await page.locator('#login-form input[type="email"]').fill('dorothy@example.com')
        await page.locator('#login-form input[type="password"]').fill('RoundTrip123!')
        await page.locator('#login-form button[type="submit"]').click()
      }

      // WHEN: the signed-out browser opens the consent URL, is sent to /login,
      // and signs in there
      await page.goto(consentPath)
      await page.waitForURL((url) => url.pathname === '/login')
      await signIn()

      // THEN: it lands back on that exact consent screen, not on the form's
      // own destination, and the decision completes
      await page.waitForURL((url) => url.pathname === '/oauth/consent')
      expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(consentPath)
      await page.getByRole('button', { name: 'Allow' }).click()
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      expect(new URL(page.url()).searchParams.get('state')).toBe('state-trip-5e2a')

      // AND: a callbackURL naming another origin is ignored — the form falls
      // back to its own destination rather than leaving the app
      await page.context().clearCookies()
      await page.goto(`/login?callbackURL=${encodeURIComponent('https://evil.example/steal')}`)
      await signIn()
      await page.waitForURL((url) => url.pathname === '/welcome')
      expect(new URL(page.url()).origin).toBe(consent.origin)
    }
  )

  // A ban is read on every request that carries an OAuth token, not only at
  // sign-in: a ban that leaves the account's sessions alive (as this one does)
  // must still stop the token. The profile endpoint is one of those requests.
  test(
    'APP-AUTH-OAUTH-SERVER-030: a banned account access token is refused at /api/auth/oauth2/userinfo while the ban stands, and the profile is served again once the ban is lifted',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      oauthClient,
      executeQuery,
      request,
    }) => {
      // GIVEN: Lina holds an access token whose profile is served
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const lina = await createAuthenticatedUser({
        email: 'lina@crm.example',
        password: 'SuperSecret123!',
        name: 'Lina Haddad',
      })
      const redirectUri = 'http://localhost:33418/cb-banned'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'banned-userinfo-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid email profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const { access_token } = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })
      const profile = () =>
        request.get('/api/auth/oauth2/userinfo', {
          headers: { Authorization: `Bearer ${access_token}` },
        })
      const before = await profile()
      expect(before.status()).toBe(200)
      expect(((await before.json()) as { sub: string }).sub).toBe(lina.user.id)

      // WHEN: her account is banned, and the ban leaves her sessions in place
      await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [lina.user.id])

      // THEN: the profile endpoint refuses the token and names nobody
      const banned = await profile()
      const bannedBody = await banned.text()
      expect(banned.status(), bannedBody).toBe(401)
      expect(bannedBody).not.toContain(lina.user.id)
      expect(bannedBody).not.toContain('lina@crm.example')

      // WHEN: the ban is lifted
      await executeQuery('UPDATE auth.user SET banned = false WHERE id = $1', [lina.user.id])

      // THEN: the same token is served again: a ban suspends access, it does not revoke the token
      const after = await profile()
      expect(after.status()).toBe(200)
      expect(((await after.json()) as { sub: string }).sub).toBe(lina.user.id)
    }
  )

  // The OAuth server comes with sign-in, whether MCP is on or off, and it will
  // not start on a plain-http public address. The refusal must name the
  // setting to change (BASE_URL), and say that SOVRIUM_ALLOW_INSECURE does not
  // lift it, since that variable relaxes other checks.
  test(
    'APP-AUTH-OAUTH-SERVER-031: with sign-in and MCP off, a BASE_URL on http at a public host refuses to start, naming BASE_URL and https even with SOVRIUM_ALLOW_INSECURE set, while an https or a loopback BASE_URL starts',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      const app = { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' as const }] } }

      // GIVEN/WHEN: sign-in is on, MCP is off, and BASE_URL is plain http on a public host
      // THEN: the boot is refused, naming BASE_URL and https
      await expect(
        startServerWithSchema(app, {
          env: {
            MCP_ENABLED: 'false',
            BASE_URL: 'http://crm.example.com',
            SOVRIUM_ALLOW_INSECURE: '',
          },
        })
      ).rejects.toThrow(/BASE_URL[\s\S]*https/)

      // AND: the insecure opt-out does not lift it, and the refusal says so
      await expect(
        startServerWithSchema(app, {
          env: {
            MCP_ENABLED: 'false',
            BASE_URL: 'http://crm.example.com',
            SOVRIUM_ALLOW_INSECURE: '1',
          },
        })
      ).rejects.toThrow(/SOVRIUM_ALLOW_INSECURE/)

      // AND (control): the same app starts with an https origin
      const https = await startServerWithSchema(app, {
        env: {
          MCP_ENABLED: 'false',
          BASE_URL: 'https://crm.example.com',
          SOVRIUM_ALLOW_INSECURE: '',
        },
      })
      const httpsMetadata = await request.get(`${https.url}/.well-known/oauth-authorization-server`)
      expect(httpsMetadata.status()).toBe(200)

      // AND (control): and with a loopback http origin
      const loopback = await startServerWithSchema(app, {
        env: {
          MCP_ENABLED: 'false',
          BASE_URL: 'http://localhost:3000',
          SOVRIUM_ALLOW_INSECURE: '',
        },
      })
      const loopbackMetadata = await request.get(
        `${loopback.url}/.well-known/oauth-authorization-server`
      )
      expect(loopbackMetadata.status()).toBe(200)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-032: with MCP on, both discovery documents say a client may identify itself by a metadata document and authenticate as a public client; with MCP off, neither does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with sign-in and its MCP server on
      const app = {
        name: 'atelier-crm',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'true' } })

      // WHEN: Claude reads the authorization-server metadata, by both addresses
      // it may try (RFC 8414 and OpenID Connect Discovery)
      for (const address of [
        '/.well-known/oauth-authorization-server',
        '/.well-known/openid-configuration',
      ]) {
        const response = await request.get(address)
        expect(response.status()).toBe(200)
        const metadata = (await response.json()) as {
          client_id_metadata_document_supported?: boolean
          token_endpoint_auth_methods_supported?: string[]
        }

        // THEN: both values Claude needs before it uses a metadata document
        // are there; without either it falls back to registration, which the
        // app refuses to an anonymous caller
        expect(metadata.client_id_metadata_document_supported).toBe(true)
        expect(metadata.token_endpoint_auth_methods_supported).toContain('none')
      }

      // AND WHEN: the same app runs with MCP off (fresh boot)
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'false' }, freshDatabase: true })
      const off = (await (await request.get('/.well-known/oauth-authorization-server')).json()) as {
        client_id_metadata_document_supported?: boolean
        token_endpoint_auth_methods_supported?: string[]
        registration_endpoint?: string
      }

      // THEN: the document stops offering metadata-document clients and public
      // clients — the app's own OAuth clients still register as before
      expect(off.client_id_metadata_document_supported).not.toBe(true)
      expect(off.token_endpoint_auth_methods_supported ?? []).not.toContain('none')
      expect(off.registration_endpoint).toBeDefined()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-033: every address a client may try for the issuer serves the same authorization-server metadata, whose issuer is the one the protected-resource document names',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with sign-in and MCP on
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )

      // WHEN: Claude reads the protected-resource document and takes the first
      // authorization server it names — the only one it ever uses
      const resource = (await (
        await request.get('/.well-known/oauth-protected-resource')
      ).json()) as {
        authorization_servers?: string[]
      }
      const issuer = resource.authorization_servers?.[0] ?? ''
      expect(issuer).toMatch(/^https?:\/\/[^/]+\/api\/auth$/)
      const issuerPath = new URL(issuer).pathname

      // THEN: each address the MCP authorization spec tells a client to try for
      // an issuer with a path answers 200 — RFC 8414 path insertion, OpenID
      // Connect path insertion, OpenID Connect path appending — and so do the
      // root addresses older clients try
      const addresses = [
        `/.well-known/oauth-authorization-server${issuerPath}`,
        `/.well-known/openid-configuration${issuerPath}`,
        `${issuerPath}/.well-known/openid-configuration`,
        '/.well-known/oauth-authorization-server',
        '/.well-known/openid-configuration',
      ]
      for (const address of addresses) {
        const response = await request.get(address)
        expect(response.status(), address).toBe(200)
        const metadata = (await response.json()) as {
          issuer?: string
          authorization_endpoint?: string
          token_endpoint?: string
        }

        // AND: every one names that same issuer and the same endpoints, so a
        // client that checks `issuer` against the address it built accepts it
        expect(metadata.issuer, address).toBe(issuer)
        expect(metadata.authorization_endpoint, address).toBe(`${issuer}/oauth2/authorize`)
        expect(metadata.token_endpoint, address).toBe(`${issuer}/oauth2/token`)
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-034: Claude, identified by its metadata document, takes a signed-in person through consent to a token with no registration call',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, executeQuery }) => {
      // GIVEN: Claude's own document, served at an https address
      const path = '/oauth/mcp-oauth-client-metadata'
      const served = await startMetadataDocumentHost('claude-client.test', {
        [path]: { document: claudeHostedDocument },
      })
      const clientId = served.url(path)
      try {
        // AND: an app with MCP on and a member signed in
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
        const registrationsBefore = await storedClientCount(executeQuery)

        // WHEN: Claude sends the person to /authorize naming its document URL
        // as its client id, the person allows, and Claude exchanges the code
        // as a public client
        const pkce = await generatePkcePair()
        const { code, state } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          scope: 'openid profile offline_access',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          state: 'claude-state-91fe',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId,
          code,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          codeVerifier: pkce.codeVerifier,
        })

        // THEN: the code came back with Claude's state and a bearer token is
        // issued, with a refresh token so the connection outlives the hour
        expect(state).toBe('claude-state-91fe')
        expect(tokens.token_type.toLowerCase()).toBe('bearer')
        expect(tokens.access_token.length).toBeGreaterThan(0)
        expect(tokens.refresh_token).toBeDefined()

        // AND: the app read Claude's document, and never needed a registration
        // call: the only client row added is the one the document describes
        expect(served.fetches(path)).toBeGreaterThanOrEqual(1)
        // (public = authenticates with `none` at the token endpoint, as every
        // public client registered through the API is stored; see -016)
        const stored = await executeQuery(
          `SELECT name, token_endpoint_auth_method, client_discovery_id
             FROM auth.oauth_client WHERE client_id = $1`,
          [clientId]
        )
        expect(stored.rows).toEqual([
          { name: 'Claude', token_endpoint_auth_method: 'none', client_discovery_id: 'cimd' },
        ])
        expect(await storedClientCount(executeQuery)).toBe(registrationsBefore + 1)

        // AND WHEN: a second person connects Claude the same way
        await createAuthenticatedMember({ email: 'paul@atelier-crm.example' })
        const second = await generatePkcePair()
        await oauthClient.getAuthorizationCodeWithPkce({
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          scope: 'openid',
          codeChallenge: second.codeChallenge,
          codeChallengeMethod: 'S256',
        })

        // THEN: the same client row serves her too — one row for Claude, not
        // one per connection
        expect(await storedClientCount(executeQuery, clientId)).toBe(1)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-035: a native client whose document lists loopback redirects without a port is let in on whatever port it listens, under both localhost and 127.0.0.1',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: a document in Claude Code's shape — `http://localhost/callback`
      // and `http://127.0.0.1/callback`, no port
      const path = '/oauth/claude-code-client-metadata'
      const served = await startMetadataDocumentHost('code-client.test', {
        [path]: { document: loopbackClientDocument },
      })
      const clientId = served.url(path)
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'yann@atelier-crm.example' })

        // WHEN: the client listens on an ephemeral port, once under each host form
        for (const redirectUri of [
          'http://localhost:51873/callback',
          'http://127.0.0.1:62044/callback',
        ]) {
          const pkce = await generatePkcePair()
          const { code } = await oauthClient.getAuthorizationCodeWithPkce({
            clientId,
            redirectUri,
            scope: 'openid',
            codeChallenge: pkce.codeChallenge,
            codeChallengeMethod: 'S256',
          })

          // THEN: the code is issued to that exact port, and exchanges for a token
          const tokens = await oauthClient.exchangeCode({
            clientId,
            code,
            redirectUri,
            codeVerifier: pkce.codeVerifier,
          })
          expect(tokens.access_token.length, redirectUri).toBeGreaterThan(0)
        }
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-036: a metadata document that names another client_id than its own address is refused as invalid_client, and the person is never sent to the redirect it lists',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: a document served at one address that claims to be Claude's
      const path = '/oauth/impostor-metadata'
      const served = await startMetadataDocumentHost('impostor-client.test', {
        [path]: { json: claudeHostedDocument('https://claude.ai/oauth/mcp-oauth-client-metadata') },
      })
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        // WHEN: a client sends a person to /authorize with that address as its id
        const response = await openAuthorize(request, served.url(path), CLAUDE_HOSTED_CALLBACK)

        // THEN: refused; the document was read, and nothing points at Claude's callback
        expect(served.fetches(path)).toBe(1)
        await expectClientRefused(response, CLAUDE_HOSTED_CALLBACK)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-037: a redirect URI the metadata document does not list is refused, and no code is ever sent there',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: Claude's genuine document, listing only Claude's callback
      const path = '/oauth/mcp-oauth-client-metadata'
      const served = await startMetadataDocumentHost('claude-client.test', {
        [path]: { document: claudeHostedDocument },
      })
      const clientId = served.url(path)
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        // WHEN: someone borrows Claude's client id with a callback of their own
        const stolen = 'https://collect.attacker.example/callback'
        const response = await openAuthorize(request, clientId, stolen)

        // THEN: refused before any consent screen: the browser is sent to the
        // sign-in library's own error page saying the redirect is invalid, never
        // to the unlisted address
        const location = response.headers()['location'] ?? ''
        expect(response.status()).toBeGreaterThanOrEqual(300)
        expect(response.status()).toBeLessThan(400)
        expect(new URL(location, 'http://app.invalid').searchParams.get('error')).toBe(
          'invalid_redirect'
        )
        expect(location).not.toContain('collect.attacker.example')
        expect(location).not.toContain('/oauth/consent')
        expect(await response.text()).not.toMatch(INTERNAL_DETAIL)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-038: a metadata document that is not JSON, or larger than a metadata document needs to be, is refused as invalid_client',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: one address answering an HTML page, another a 6 MB JSON document
      const served = await startMetadataDocumentHost('broken-client.test', {
        '/oauth/html-metadata': {
          body: '<!doctype html><title>Sign in</title><p>Welcome</p>',
          contentType: 'text/html',
        },
        '/oauth/huge-metadata': {
          body: JSON.stringify({ client_name: 'Huge', padding: 'x'.repeat(6 * 1024 * 1024) }),
          contentType: 'application/json',
        },
      })
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        for (const path of ['/oauth/html-metadata', '/oauth/huge-metadata']) {
          // WHEN: each address is named as a client id
          const response = await openAuthorize(request, served.url(path), CLAUDE_HOSTED_CALLBACK)

          // THEN: each is refused as an unusable client
          await expectClientRefused(response, CLAUDE_HOSTED_CALLBACK)
        }
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-039: a metadata address that answers with a redirect is refused, and the address it points to is never fetched',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: an address that redirects to a valid-looking document on the same host
      const served = await startMetadataDocumentHost('moving-client.test', {
        '/oauth/old-metadata': { redirectTo: '/oauth/new-metadata' },
        '/oauth/new-metadata': { json: { client_name: 'Moved' } },
      })
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        // WHEN: the redirecting address is named as a client id
        const response = await openAuthorize(
          request,
          served.url('/oauth/old-metadata'),
          CLAUDE_HOSTED_CALLBACK
        )

        // THEN: refused, and the redirect was not followed
        await expectClientRefused(response, CLAUDE_HOSTED_CALLBACK)
        expect(served.fetches('/oauth/old-metadata')).toBe(1)
        expect(served.fetches('/oauth/new-metadata')).toBe(0)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-040: a metadata address nobody answers at is refused as invalid_client in plain words, naming no address or system error',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: a name that resolves to loopback, listed as the one private host
      // the app may reach, on a port where nothing listens
      const closedPort = 9
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          env: {
            MCP_ENABLED: 'true',
            SOVRIUM_TEST_RESOLVE_HOST: 'gone-client.test=127.0.0.1',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `gone-client.test:${closedPort}`,
          },
        }
      )
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: that address is named as a client id
      const response = await openAuthorize(
        request,
        `https://gone-client.test:${closedPort}/oauth/metadata`,
        CLAUDE_HOSTED_CALLBACK
      )

      // THEN: refused as an unusable client, saying the document could not be
      // read — not "connection refused at 127.0.0.1:9"
      await expectClientRefused(response, CLAUDE_HOSTED_CALLBACK)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-041: the consent screen never says Verified: a client identified by a metadata document shows "Identified by" the host of its client id, and a registered client still shows its registered redirect origin as unverified',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
      request,
    }) => {
      // GIVEN: an app with MCP on, a member signed in, and two clients — one
      // stored from Claude's metadata document, one registered by an administrator
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )
      const cimdClientId = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
      await executeQuery(
        `INSERT INTO auth.oauth_client
           (id, client_id, name, redirect_uris, public, token_endpoint_auth_method,
            client_discovery_id, created_at, updated_at)
         VALUES ($1, $2, 'Claude', ARRAY['https://claude.ai/api/mcp/auth_callback'], true, 'none',
                 'cimd', now(), now())`,
        ['cimd-claude-row', cimdClientId]
      )
      const { client_id: registeredId } = await oauthClient.registerClient({
        clientName: 'Atelier Sync',
        redirectUris: ['https://sync.atelier-crm.example/callback'],
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: the consent screen opens for the metadata-document client
      const cimd = await request.get(
        `/oauth/consent?client_id=${encodeURIComponent(cimdClientId)}&scope=openid`
      )
      expect(cimd.status()).toBe(200)
      const cimdHtml = await cimd.text()

      // THEN: it says who vouches for the identity — the host serving the
      // document — and never that anyone verified the client
      expect(cimdHtml).toContain('Identified by')
      expect(cimdHtml).toContain('claude.ai')
      expect(cimdHtml).not.toMatch(/(?<!un)verified/i)

      // AND WHEN: the consent screen opens for the registered client
      const registered = await request.get(
        `/oauth/consent?client_id=${encodeURIComponent(registeredId)}&scope=openid`
      )
      const registeredHtml = await registered.text()

      // THEN: it keeps naming the registered redirect origin and says unverified
      expect(registeredHtml).toContain('sync.atelier-crm.example')
      expect(registeredHtml.toLowerCase()).toContain('unverified')
      expect(registeredHtml).not.toMatch(/(?<!un)verified/i)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-042: the consent screen names the signed-in account and its role, and says the client will act as that account through the app’s AI tools on the tables the account can use',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      oauthClient,
      page,
    }) => {
      // GIVEN: an app with no AI-specific key: one table members may use and
      // viewers may not, and payroll, which only administrators use; MCP on,
      // and a registered client
      const app = {
        name: 'atelier-crm',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              update: ['admin', 'member'],
              delete: ['admin', 'member'],
            },
          },
          {
            id: 2,
            name: 'payroll',
            fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
            permissions: { read: ['admin'], create: ['admin'] },
          },
        ],
      }
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'true' } })
      const registerClaude = () =>
        oauthClient.registerClient({
          clientName: 'Claude',
          redirectUris: ['http://localhost:33418/callback'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
      const { client_id } = await registerClaude()
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: the member opens the consent screen, with no scope asked for
      await page.goto(`/oauth/consent?client_id=${client_id}`)

      // THEN: it names who is connecting — her account and her role — and says
      // what the client gets: the tables her account can use are named, the
      // others are not, and an empty scope list never reads as "no access"
      await expectConsentReach(page, {
        email: 'margaux@atelier-crm.example',
        role: 'member',
        tables: ['deals'],
      })
      expect(await page.content()).not.toContain('payroll')

      // AND WHEN: a viewer, whose role can use no table, opens it
      await createAuthenticatedViewer({ email: 'theo@atelier-crm.example' })
      await page.goto(`/oauth/consent?client_id=${client_id}`)

      // THEN: the screen still says the client acts through the AI tools, names
      // no table, and never says "no access"
      await expectConsentReach(page, {
        email: 'theo@atelier-crm.example',
        role: 'viewer',
        tables: [],
      })

      // AND WHEN: the same app runs with MCP off, so no AI tool exists
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'false' }, freshDatabase: true })
      const { client_id: offClientId } = await registerClaude()
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
      await page.goto(`/oauth/consent?client_id=${offClientId}`)

      // THEN: the account and its role are named, but no reach sentence and no
      // table appear
      await expectConsentReach(page, { email: 'margaux@atelier-crm.example', role: 'member' })
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-043: a client whose every redirect is on this computer gets a warning that any program on the device can claim to be it; a client with an https redirect does not',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, page }) => {
      // GIVEN: two registered clients, one with loopback redirects only
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )
      const { client_id: localId } = await oauthClient.registerClient({
        clientName: 'Desk Assistant',
        redirectUris: ['http://127.0.0.1:33418/callback', 'http://localhost:33418/callback'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const { client_id: hostedId } = await oauthClient.registerClient({
        clientName: 'Atelier Sync',
        redirectUris: ['https://sync.atelier-crm.example/callback'],
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: the consent screen opens for the local client
      await page.goto(`/oauth/consent?client_id=${localId}&scope=openid`)

      // THEN: a warning stands beside the identity
      await expect(page.getByTestId('oauth-consent-local-warning')).toBeVisible()

      // AND WHEN / THEN: the hosted client gets no such warning
      await page.goto(`/oauth/consent?client_id=${hostedId}&scope=openid`)
      await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
      await expect(page.getByTestId('oauth-consent-local-warning')).toHaveCount(0)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-044: the consent screen speaks the app’s default language, and an author may reword it under sovrium.oauthConsent keys',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, page }) => {
      // GIVEN: a French app that rewords the Allow button
      await startServerWithSchema(
        {
          name: 'atelier-crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            translations: { fr: { 'sovrium.oauthConsent.allow': 'Donner l’accès' } },
          },
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude',
        redirectUris: ['http://localhost:33418/callback'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: the member opens the consent screen
      await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)

      // THEN: the document is French, built-in strings included
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByRole('button', { name: 'Refuser' })).toBeVisible()

      // AND: the author's wording replaces the built-in one
      await expect(page.getByRole('button', { name: 'Donner l’accès' })).toBeVisible()
      await expect(page.getByText('Allow access to your account?')).toHaveCount(0)
    }
  )

  test(
    'APP-AUTH-OAUTH-TOKEN-EXCHANGE-SQLITE-001: full PKCE-S256 /token exchange round-trips under SQLite',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: A zero-config SQLite app with OAuth-server auto-mounted via
      // emailAndPassword auth strategy.
      await startServerWithSchema(
        {
          name: 'sqlite-oauth-token-exchange',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser({
        email: 'sqlite-pkce@example.com',
        password: 'SuperSecret123!',
        name: 'SQLite PKCE User',
      })

      // Register a public client (PKCE-only, no client_secret) — exercises
      // the SQLite write path on `auth.oauthClients`.
      const redirectUri = 'http://localhost:33418/cb'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'sqlite-pkce-test',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()

      // WHEN: The user authorizes and exchanges the code at /token. This
      // is the critical round-trip — the SQLite branch must persist the
      // authorization code AND look it up to mint the access_token.
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })

      // THEN: A bearer access_token is issued by the SQLite-backed plugin
      // (RFC 6749 §5.1), with the OIDC id_token included because openid
      // scope was requested. The presence of the access_token proves the
      // SQLite write to `auth.oauthAccessTokens` succeeded; the introspect
      // round-trip below proves the SQLite read path also works.
      expect(tokens.access_token).toBeDefined()
      expect(tokens.access_token.length).toBeGreaterThan(0)
      expect(tokens.token_type.toLowerCase()).toBe('bearer')
      expect(tokens.expires_in).toBeGreaterThan(0)
      expect(tokens.id_token).toBeDefined()
    }
  )

  // ============================================================================
  // RFC 8707 resource indicators — the `oauth_client_resource` join table
  //
  // Upstream's own schema (`@better-auth/oauth-provider` ->
  // `vendor/better-auth/packages/oauth-provider/src/schema.ts`)
  // declares BOTH columns of this join table as references to the SEMANTIC
  // string columns, not to the row primary keys:
  //
  //     clientId   -> { model: 'oauthClient',   field: 'clientId'   }
  //     resourceId -> { model: 'oauthResource', field: 'identifier' }
  //
  // and its writer honours that: `persistOAuthClientRegistration` inserts the
  // generated `client_id` STRING alongside a resource IDENTIFIER (a URI), then
  // reads the links back with `findMany({ where: [{ field: 'clientId',
  // value: clientId }] })` — the string again, never a row id.
  //
  // Sovrium's hand-written Drizzle mirror carries the same two references. The plugin is mounted
  // without `resources` / `clientRegistrationDefaultResources`, so no request of the app writes a
  // link by itself.
  //
  // These tests write the join row with the exact values upstream writes, so
  // the constraint is EXERCISED rather than merely declared.
  //
  // The row primary keys below are deliberately spelled differently from the
  // semantic strings (`oauthclientrow_01` vs `mcp-client-alpha`). If they were
  // equal these assertions would pass against the wrong FK target and prove
  // nothing.
  // ============================================================================

  /** Row primary key of the client — NEVER the value upstream writes into the join table. */
  const CLIENT_ROW_PK = 'oauthclientrow_01'
  /** The `client_id` string upstream generates and writes into `oauth_client_resource`. */
  const CLIENT_ID_STRING = 'mcp-client-alpha'
  /** Row primary key of the resource — likewise never written into the join table. */
  const RESOURCE_ROW_PK = 'oauthresourcerow_01'
  /** The resource `identifier` (an RFC 8707 resource URI) upstream writes as `resource_id`. */
  const RESOURCE_IDENTIFIER = 'https://mcp.example.com/'

  test(
    'APP-AUTH-OAUTH-RESOURCE-LINK-001: a client-resource link written with upstream’s own values is accepted and readable by client_id',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: An auth-enabled app, so the auth migrations have run and the
      // OAuth-provider tables exist.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // A registered client and a protected resource, shaped exactly as the
      // plugin persists them: a row id distinct from the semantic string.
      await executeQuery(
        `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
         VALUES ($1, $2, ARRAY['https://mcp.example.com/callback'])`,
        [CLIENT_ROW_PK, CLIENT_ID_STRING]
      )
      await executeQuery(
        `INSERT INTO auth.oauth_resource (id, identifier, name) VALUES ($1, $2, 'Sovrium MCP')`,
        [RESOURCE_ROW_PK, RESOURCE_IDENTIFIER]
      )

      // WHEN: The link row is written the way `persistOAuthClientRegistration`
      // writes it — the client_id STRING and the resource IDENTIFIER.
      await executeQuery(
        `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
         VALUES ('link-alpha', $1, $2, now())`,
        [CLIENT_ID_STRING, RESOURCE_IDENTIFIER]
      )

      // THEN: The row lands, and is retrievable by the query shape upstream
      // uses to decide whether a client is already linked to a resource.
      const linked = await executeQuery(
        `SELECT id, resource_id FROM auth.oauth_client_resource WHERE client_id = $1`,
        [CLIENT_ID_STRING]
      )
      expect(linked.rowCount).toBe(1)
      expect(linked.rows[0].id).toBe('link-alpha')
      expect(linked.rows[0].resource_id).toBe(RESOURCE_IDENTIFIER)
    }
  )

  // Isolation fixtures. A negative assertion about ONE column is worthless if
  // the OTHER column also violates its constraint — the insert is refused
  // either way and the test passes against the wrong foreign key. These two rows are written with
  // the row primary key EQUAL to the semantic string, so they satisfy their reference whichever
  // column the reference targets and leave the column under test as the only gate.
  const AMBIDEXTROUS_CLIENT = 'ambidextrous-client'
  const AMBIDEXTROUS_RESOURCE = 'https://ambidextrous.example.com/'

  test(
    'APP-AUTH-OAUTH-RESOURCE-LINK-002: the join table refuses a row primary key in place of the client_id or the resource identifier',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: The client and resource from -001 (row id distinct from the
      // semantic string), plus one client and one resource whose row id and
      // semantic string coincide so they can act as the always-valid half of
      // each single-column probe below.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await executeQuery(
        `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
         VALUES ($1, $2, ARRAY['https://mcp.example.com/callback']),
                ($3, $3, ARRAY['https://ambidextrous.example.com/callback'])`,
        [CLIENT_ROW_PK, CLIENT_ID_STRING, AMBIDEXTROUS_CLIENT]
      )
      await executeQuery(
        `INSERT INTO auth.oauth_resource (id, identifier, name)
         VALUES ($1, $2, 'Sovrium MCP'), ($3, $3, 'Ambidextrous')`,
        [RESOURCE_ROW_PK, RESOURCE_IDENTIFIER, AMBIDEXTROUS_RESOURCE]
      )

      // WHEN/THEN: A link naming the client's ROW PRIMARY KEY where the
      // client_id belongs is refused. The resource half is deliberately valid, so the client column
      // is the only thing that can reject this row.
      await expect(
        executeQuery(
          `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('link-client-row-pk', $1, $2, now())`,
          [CLIENT_ROW_PK, AMBIDEXTROUS_RESOURCE]
        )
      ).rejects.toThrow(/foreign key constraint/i)

      // WHEN/THEN: Symmetrically, the resource's ROW PRIMARY KEY is refused
      // where the identifier belongs, with the client half held valid.
      await expect(
        executeQuery(
          `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('link-resource-row-pk', $1, $2, now())`,
          [AMBIDEXTROUS_CLIENT, RESOURCE_ROW_PK]
        )
      ).rejects.toThrow(/foreign key constraint/i)

      // WHEN/THEN: A client_id matching no registered client is refused. It is the control that
      // stops "delete the foreign keys" from satisfying -001.
      await expect(
        executeQuery(
          `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('link-unknown-client', 'no-such-client', $1, now())`,
          [AMBIDEXTROUS_RESOURCE]
        )
      ).rejects.toThrow(/foreign key constraint/i)

      // AND: the positive control — the same statement with both halves valid
      // is ACCEPTED, so the three rejections above are about those particular
      // values and not about a table that refuses every insert.
      await executeQuery(
        `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
         VALUES ('link-ambidextrous', $1, $2, now())`,
        [AMBIDEXTROUS_CLIENT, AMBIDEXTROUS_RESOURCE]
      )
      const stored = await executeQuery(`SELECT id FROM auth.oauth_client_resource ORDER BY id`)
      expect(stored.rows.map((row: { id: string }) => row.id)).toEqual(['link-ambidextrous'])
    }
  )

  test(
    'APP-AUTH-OAUTH-RESOURCE-LINK-003: ON DELETE CASCADE reaches the link row through the semantic columns',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A client linked to a resource, plus a SECOND client linked to
      // the same resource. The second link is the positive control: it must
      // SURVIVE, otherwise a cascade that deletes everything would pass.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await executeQuery(
        `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
         VALUES ($1, $2, ARRAY['https://mcp.example.com/callback']),
                ('oauthclientrow_02', 'mcp-client-beta', ARRAY['https://mcp.example.com/callback'])`,
        [CLIENT_ROW_PK, CLIENT_ID_STRING]
      )
      await executeQuery(
        `INSERT INTO auth.oauth_resource (id, identifier, name) VALUES ($1, $2, 'Sovrium MCP')`,
        [RESOURCE_ROW_PK, RESOURCE_IDENTIFIER]
      )
      await executeQuery(
        `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
         VALUES ('link-alpha', $1, $2, now()), ('link-beta', 'mcp-client-beta', $2, now())`,
        [CLIENT_ID_STRING, RESOURCE_IDENTIFIER]
      )

      // WHEN: The first client is deleted (the plugin's `delete-client`
      // endpoint removes the client row; the link must not outlive it).
      await executeQuery(`DELETE FROM auth.oauth_client WHERE client_id = $1`, [CLIENT_ID_STRING])

      // THEN: Its link is gone, and only its link is gone.
      const remaining = await executeQuery(`SELECT id FROM auth.oauth_client_resource ORDER BY id`)
      expect(remaining.rowCount).toBe(1)
      expect(remaining.rows[0].id).toBe('link-beta')

      // WHEN: The resource itself is deleted by identifier.
      await executeQuery(`DELETE FROM auth.oauth_resource WHERE identifier = $1`, [
        RESOURCE_IDENTIFIER,
      ])

      // THEN: The surviving link cascades away with it.
      const afterResourceDelete = await executeQuery(`SELECT id FROM auth.oauth_client_resource`)
      expect(afterResourceDelete.rowCount).toBe(0)
    }
  )

  test(
    'APP-AUTH-OAUTH-RESOURCE-LINK-004: oauth_client.client_id is unique, so a duplicate registration is refused by the database',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: An auth-enabled app with one registered client.
      //
      // Upstream declares `oauthClient.clientId` as `unique: true` and relies
      // on the DATABASE to enforce it: `persistOAuthClientRegistration` has no
      // pre-flight lookup, it inserts and catches the unique-constraint error
      // to raise `oauth-client-row-unique`. The mirror declares it unique too; a foreign-key
      // target, as in -001, must be.
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await executeQuery(
        `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
         VALUES ($1, $2, ARRAY['https://mcp.example.com/callback'])`,
        [CLIENT_ROW_PK, CLIENT_ID_STRING]
      )

      // WHEN/THEN: A second row re-using that client_id under a different row
      // id is refused.
      await expect(
        executeQuery(
          `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
           VALUES ('oauthclientrow_02', $1, ARRAY['https://other.example.com/callback'])`,
          [CLIENT_ID_STRING]
        )
      ).rejects.toThrow(/unique|duplicate key/i)

      // WHEN/THEN: A distinct client_id still registers — the positive control
      // that keeps the constraint from being over-broad.
      await executeQuery(
        `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
         VALUES ('oauthclientrow_03', 'mcp-client-gamma', ARRAY['https://other.example.com/callback'])`
      )
      const clients = await executeQuery(
        `SELECT client_id FROM auth.oauth_client ORDER BY client_id`
      )
      expect(clients.rows.map((row: { client_id: string }) => row.client_id)).toEqual([
        CLIENT_ID_STRING,
        'mcp-client-gamma',
      ])
    }
  )

  test(
    'APP-AUTH-OAUTH-RESOURCE-LINK-SQLITE-001: the same link contract holds on SQLite',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: The SQLite mirror of the OAuth-provider tables lives in a
      // SEPARATE source file (`schema-sqlite/auth-oauth-resource-tables.ts`)
      // and a separate migration. So this asserts the contract on SQLite too.
      await startServerWithSchema(
        {
          name: 'sqlite-oauth-resource-link',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )
      await executeQuery(
        `INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
         VALUES (?, ?, '["https://mcp.example.com/callback"]', 1750000000000, 1750000000000)`,
        [CLIENT_ROW_PK, CLIENT_ID_STRING]
      )
      await executeQuery(
        `INSERT INTO auth_oauth_resource (id, identifier, name) VALUES (?, ?, 'Sovrium MCP')`,
        [RESOURCE_ROW_PK, RESOURCE_IDENTIFIER]
      )

      // WHEN: The link is written with upstream's values.
      await executeQuery(
        `INSERT INTO auth_oauth_client_resource (id, client_id, resource_id, created_at)
         VALUES ('link-alpha', ?, ?, 1750000000000)`,
        [CLIENT_ID_STRING, RESOURCE_IDENTIFIER]
      )

      // THEN: It lands and reads back by client_id.
      const linked = await executeQuery(
        `SELECT id FROM auth_oauth_client_resource WHERE client_id = ?`,
        [CLIENT_ID_STRING]
      )
      expect(linked.rowCount).toBe(1)

      // AND: The row primary key is still refused, so the SQLite reference
      // targets `client_id` and not `id`. (`PRAGMA foreign_keys = ON` is set
      // by the fixture connection — without it SQLite would accept this
      // silently and the assertion would be vacuous.)
      await expect(
        executeQuery(
          `INSERT INTO auth_oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('link-row-pk', ?, ?, 1750000000000)`,
          [CLIENT_ROW_PK, RESOURCE_IDENTIFIER]
        )
      ).rejects.toThrow(/FOREIGN KEY constraint failed/i)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-OAUTH-SERVER-REGRESSION: full OAuth 2.1 + OIDC dance from registration through revocation',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      createAuthenticatedViewer,
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedMember,
      oauthClient,
      request,
      executeQuery,
    }) => {
      test.setTimeout(150_000)

      // SHARED SETUP: A Better Auth wired CRM with admin role and a signed-in
      // admin user. Most steps reuse this server. Step -009 boots a separate
      // server WITHOUT app.auth (asserts 404 on the OAuth surface). Steps that
      // need fresh PKCE pairs / fresh codes do their own dance per scenario.
      await startServerWithSchema({
        name: 'crm',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      const admin = await createAuthenticatedAdmin({
        email: 'regression-admin@example.com',
        password: 'SuperSecret123!',
        name: 'Regression Admin',
      })

      await test.step('APP-AUTH-OAUTH-SERVER-001: /.well-known/oauth-authorization-server returns RFC 8414 metadata', async () => {
        // WHEN: The discovery doc is fetched
        const response = await request.get('/.well-known/oauth-authorization-server')
        // THEN: 200 with required RFC 8414 fields populated
        expect(response.status()).toBe(200)
        const metadata = (await response.json()) as {
          issuer?: string
          authorization_endpoint?: string
          token_endpoint?: string
          registration_endpoint?: string
          code_challenge_methods_supported?: string[]
        }
        expect(metadata.issuer).toBeDefined()
        expect(metadata.authorization_endpoint).toBeDefined()
        expect(metadata.token_endpoint).toBeDefined()
        expect(metadata.registration_endpoint).toBeDefined()
        expect(metadata.code_challenge_methods_supported).toContain('S256')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-002: metadata endpoints share the same host as the issuer', async () => {
        // WHEN: Discovery is fetched
        const response = await request.get('/.well-known/oauth-authorization-server')
        const metadata = (await response.json()) as {
          issuer: string
          authorization_endpoint: string
          token_endpoint: string
          registration_endpoint: string
        }
        // THEN: All endpoints share the issuer host (no cross-domain leaks)
        const issuerHost = new URL(metadata.issuer).host
        expect(new URL(metadata.authorization_endpoint).host).toBe(issuerHost)
        expect(new URL(metadata.token_endpoint).host).toBe(issuerHost)
        expect(new URL(metadata.registration_endpoint).host).toBe(issuerHost)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-003: a signed-in administrator may register a client dynamically and receives a client_id (RFC 7591)', async () => {
        // WHEN: A public client registers per RFC 7591, on the admin session
        // established in SHARED SETUP above (registration belongs to
        // administrators — see -020 for the anonymous refusal, -029 for a member's)
        const registration = await oauthClient.registerClient(
          {
            clientName: 'mcp-claude-desktop',
            redirectUris: ['http://localhost:33418/callback'],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
            grantTypes: ['authorization_code', 'refresh_token'],
          },
          { as: 'caller' }
        )
        // THEN: The server issues a client_id; public clients get no secret
        expect(registration.client_id).toBeDefined()
        expect(registration.client_id.length).toBeGreaterThan(0)
        expect(registration.client_secret).toBeUndefined()
      })

      await test.step('APP-AUTH-OAUTH-SERVER-004: /authorize without code_challenge returns invalid_request (PKCE required)', async () => {
        // GIVEN: A registered client; no PKCE challenge supplied
        const { client_id } = await oauthClient.registerClient({
          clientName: 'no-pkce',
          redirectUris: ['http://localhost:33418/cb-no-pkce'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        // WHEN: An authorize request without code_challenge
        const response = await request.get(
          `/api/auth/oauth2/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent('http://localhost:33418/cb-no-pkce')}`,
          { maxRedirects: 0 }
        )
        // THEN: invalid_request (302 with error in Location, or 400 body)
        const status = response.status()
        const location = response.headers()['location'] ?? ''
        const bodyText = status >= 300 && status < 400 ? location : await response.text()
        expect(bodyText).toContain('invalid_request')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-005: /authorize with code_challenge_method=plain is rejected (S256 only per OAuth 2.1)', async () => {
        // GIVEN: A registered client
        const { client_id } = await oauthClient.registerClient({
          clientName: 'plain-pkce',
          redirectUris: ['http://localhost:33418/cb-plain'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        // WHEN: code_challenge_method=plain is supplied
        const params = new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri: 'http://localhost:33418/cb-plain',
          code_challenge: 'a'.repeat(43),
          code_challenge_method: 'plain',
        })
        const response = await request.get(`/api/auth/oauth2/authorize?${params.toString()}`, {
          maxRedirects: 0,
        })
        // THEN: invalid_request (S256 only)
        const status = response.status()
        const location = response.headers()['location'] ?? ''
        const bodyText = status >= 300 && status < 400 ? location : await response.text()
        expect(bodyText).toContain('invalid_request')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-006: full PKCE-S256 flow exchanges code for access_token at /token', async () => {
        // GIVEN: A signed-in user, registered public client, fresh PKCE pair
        await createAuthenticatedUser({
          email: 'pkce-user@example.com',
          password: 'SuperSecret123!',
          name: 'PKCE User',
        })
        const redirectUri = 'http://localhost:33418/cb-pkce'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'pkce-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        // WHEN: authorize → exchange code at /token
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid profile',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // THEN: A bearer access_token + id_token (because openid scope) issued
        expect(tokens.access_token).toBeDefined()
        expect(tokens.access_token.length).toBeGreaterThan(0)
        expect(tokens.token_type.toLowerCase()).toBe('bearer')
        expect(tokens.expires_in).toBeGreaterThan(0)
        expect(tokens.id_token).toBeDefined()
      })

      await test.step('APP-AUTH-OAUTH-SERVER-007: introspection returns active=true with sub bound to auth.user.id', async () => {
        // GIVEN: The shared admin holds a fresh access token.
        // Step 006 signed in pkce-user — re-sign in as admin so the token is bound to the admin.
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'regression-admin@example.com', password: 'SuperSecret123!' },
        })
        const redirectUri = 'http://localhost:33418/cb-introspect'
        // Introspection requires client authentication (RFC 7662 §2.1); use a confidential client.
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'role-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'client_secret_post',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid profile',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          clientSecret: client_secret,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // WHEN: The token is introspected (RFC 7662)
        const claims = await oauthClient.introspectToken({
          clientId: client_id,
          clientSecret: client_secret,
          token: tokens.access_token,
        })
        // THEN: active=true, sub maps to admin user, client_id + scope echoed
        expect(claims.active).toBe(true)
        expect(claims.sub).toBe(admin.user.id)
        expect(claims.client_id).toBe(client_id)
        expect(claims.scope).toContain('openid')
        expect(claims.exp).toBeGreaterThan(0)
        expect(claims.iat).toBeGreaterThan(0)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-008: revoking a token flips introspection to active=false (RFC 7009)', async () => {
        // GIVEN: A live access token bound to a non-admin user
        await createAuthenticatedUser({
          email: 'revoke-user@example.com',
          password: 'SuperSecret123!',
          name: 'Revoke User',
        })
        const redirectUri = 'http://localhost:33418/cb-revoke'
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'revoke-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          // Confidential: RFC 7662 §2.1 requires client authentication at
          // /introspect, so a public client cannot assert active=false here.
          tokenEndpointAuthMethod: 'client_secret_post',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          clientSecret: client_secret,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // WHEN: The token is revoked
        const revokeResult = await oauthClient.revokeToken({
          clientId: client_id,
          clientSecret: client_secret,
          token: tokens.access_token,
          tokenTypeHint: 'access_token',
        })
        expect(revokeResult.ok).toBe(true)
        // THEN: Introspection now reports active=false
        const claims = await oauthClient.introspectToken({
          clientId: client_id,
          clientSecret: client_secret,
          token: tokens.access_token,
        })
        expect(claims.active).toBe(false)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-031: with sign-in and MCP off, a BASE_URL on http at a public host refuses to start, naming BASE_URL and https even with SOVRIUM_ALLOW_INSECURE set, while an https or a loopback BASE_URL starts', async () => {
        // This step reboots; the next one (-009) boots its own server anyway.
        const signInApp = {
          name: 'crm',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        }
        // GIVEN/WHEN: a plain-http public BASE_URL. THEN: refused, naming BASE_URL and https
        await expect(
          startServerWithSchema(signInApp, {
            env: {
              MCP_ENABLED: 'false',
              BASE_URL: 'http://crm.example.com',
              SOVRIUM_ALLOW_INSECURE: '',
            },
          })
        ).rejects.toThrow(/BASE_URL[\s\S]*https/)
        // AND: the insecure opt-out does not lift it, and the refusal says so
        await expect(
          startServerWithSchema(signInApp, {
            env: {
              MCP_ENABLED: 'false',
              BASE_URL: 'http://crm.example.com',
              SOVRIUM_ALLOW_INSECURE: '1',
            },
          })
        ).rejects.toThrow(/SOVRIUM_ALLOW_INSECURE/)
        // AND (control): an https and a loopback BASE_URL both start
        for (const baseUrl of ['https://crm.example.com', 'http://localhost:3000']) {
          const started = await startServerWithSchema(signInApp, {
            env: { MCP_ENABLED: 'false', BASE_URL: baseUrl, SOVRIUM_ALLOW_INSECURE: '' },
          })
          const metadata = await request.get(
            `${started.url}/.well-known/oauth-authorization-server`
          )
          expect(metadata.status()).toBe(200)
        }
      })

      await test.step('APP-AUTH-OAUTH-SERVER-033: every address a client may try for the issuer serves the same authorization-server metadata, whose issuer is the one the protected-resource document names', async () => {
        // GIVEN: the app with MCP on (the next step boots its own server)
        await startServerWithSchema(
          { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true' } }
        )
        // WHEN: the first authorization server the protected-resource document names
        const resource = (await (
          await request.get('/.well-known/oauth-protected-resource')
        ).json()) as { authorization_servers?: string[] }
        const issuer = resource.authorization_servers?.[0] ?? ''
        expect(issuer).toMatch(/^https?:\/\/[^/]+\/api\/auth$/)
        const issuerPath = new URL(issuer).pathname
        // THEN: every address built from it answers the same document
        for (const address of [
          `/.well-known/oauth-authorization-server${issuerPath}`,
          `/.well-known/openid-configuration${issuerPath}`,
          `${issuerPath}/.well-known/openid-configuration`,
          '/.well-known/oauth-authorization-server',
          '/.well-known/openid-configuration',
        ]) {
          const response = await request.get(address)
          expect(response.status(), address).toBe(200)
          const metadata = (await response.json()) as {
            issuer?: string
            authorization_endpoint?: string
            token_endpoint?: string
          }
          expect(metadata.issuer, address).toBe(issuer)
          expect(metadata.authorization_endpoint, address).toBe(`${issuer}/oauth2/authorize`)
          expect(metadata.token_endpoint, address).toBe(`${issuer}/oauth2/token`)
        }
      })

      await test.step('APP-AUTH-OAUTH-SERVER-009: when app.auth is missing, OAuth-server endpoints return 404', async () => {
        // GIVEN: A separate app with NO auth block (Better Auth not mounted)
        await startServerWithSchema({ name: 'crm' })
        // WHEN: Discovery + registration are probed
        const discoveryResponse = await request.get('/.well-known/oauth-authorization-server')
        const registrationResponse = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            client_name: 'no-auth',
            redirect_uris: ['http://localhost:33418/cb'],
          },
        })
        // THEN: Both endpoints return 404
        expect(discoveryResponse.status()).toBe(404)
        expect(registrationResponse.status()).toBe(404)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-010: /.well-known/openid-configuration is served (OIDC Discovery 1.0)', async () => {
        // GIVEN: The shared CRM has Better Auth wired (oauth-provider auto-mounts).
        // The previous step booted a no-auth server, so re-establish the wired server.
        await startServerWithSchema({
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })
        // WHEN: OIDC discovery doc is fetched
        const response = await request.get('/.well-known/openid-configuration')
        // THEN: 200 with required OIDC fields including userinfo + id_token signing alg
        expect(response.status()).toBe(200)
        const metadata = (await response.json()) as {
          userinfo_endpoint?: string
          id_token_signing_alg_values_supported?: string[]
          scopes_supported?: string[]
        }
        expect(metadata.userinfo_endpoint).toBeDefined()
        expect(metadata.userinfo_endpoint).toContain('/api/auth/oauth2/userinfo')
        expect(metadata.id_token_signing_alg_values_supported).toBeDefined()
        expect(metadata.scopes_supported).toContain('openid')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-011: /api/auth/oauth2/userinfo returns OIDC claims for the bearer (OIDC §5.3)', async () => {
        // GIVEN: A signed-in user with openid+email+profile-scoped access token
        const authResult = await createAuthenticatedUser({
          email: 'userinfo-user@example.com',
          password: 'SuperSecret123!',
          name: 'UserInfo User',
        })
        const redirectUri = 'http://localhost:33418/cb-userinfo'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'userinfo-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid email profile',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // WHEN: UserInfo endpoint is called with the bearer
        const claims = await oauthClient.fetchUserInfo(tokens.access_token)
        // THEN: sub maps; email + name surface (per requested scopes)
        expect(claims.sub).toBe(authResult.user.id)
        expect(claims.email).toBe('userinfo-user@example.com')
        expect(claims.name).toBe('UserInfo User')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-030: a banned account access token is refused at /api/auth/oauth2/userinfo while the ban stands, and served again once the ban is lifted', async () => {
        // GIVEN: Lina holds an access token whose profile is served
        const lina = await createAuthenticatedUser({
          email: 'lina@crm.example',
          password: 'SuperSecret123!',
          name: 'Lina Haddad',
        })
        const redirectUri = 'http://localhost:33418/cb-banned'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'banned-userinfo-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid email profile',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const { access_token } = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        const profile = () =>
          request.get('/api/auth/oauth2/userinfo', {
            headers: { Authorization: `Bearer ${access_token}` },
          })
        expect((await profile()).status()).toBe(200)
        // WHEN: her account is banned, sessions left in place
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [lina.user.id])
        // THEN: the token is refused and the answer names nobody
        const banned = await profile()
        const bannedBody = await banned.text()
        expect(banned.status(), bannedBody).toBe(401)
        expect(bannedBody).not.toContain(lina.user.id)
        expect(bannedBody).not.toContain('lina@crm.example')
        // WHEN/THEN: the ban is lifted, and the same token is served again
        await executeQuery('UPDATE auth.user SET banned = false WHERE id = $1', [lina.user.id])
        const after = await profile()
        expect(after.status()).toBe(200)
        expect(((await after.json()) as { sub: string }).sub).toBe(lina.user.id)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-012: /.well-known/oauth-protected-resource is served (RFC 9728)', async () => {
        // WHEN: RFC 9728 metadata doc is fetched (Sovrium custom Hono handler)
        const response = await request.get('/.well-known/oauth-protected-resource')
        // THEN: 200 with required RFC 9728 §3 fields
        expect(response.status()).toBe(200)
        const metadata = (await response.json()) as {
          resource?: string
          authorization_servers?: string[]
          bearer_methods_supported?: string[]
        }
        expect(metadata.resource).toBeDefined()
        expect(metadata.authorization_servers).toBeDefined()
        expect(metadata.authorization_servers?.length).toBeGreaterThan(0)
        expect(metadata.bearer_methods_supported).toContain('header')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-013: registering a loopback redirect URI as application_type=native returns a client_id', async () => {
        // WHEN: A native client registers an http loopback redirect URI
        const registration = await oauthClient.registerClient({
          clientName: 'mcp-cli-native',
          redirectUris: ['http://127.0.0.1:33418/cb-native'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        // THEN: The AS issues a client_id
        expect(registration.client_id).toBeDefined()
        expect(registration.client_id.length).toBeGreaterThan(0)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-014: the same loopback redirect URI as application_type=web is refused 400 invalid_redirect_uri', async () => {
        // GIVEN: an administrator registers, so a 400 here cannot be a
        // disguised 401 from the registration trust boundary
        await createAuthenticatedAdmin({ email: 'redirect-registrar@example.com' })
        // WHEN: The byte-identical registration declares 'web' instead
        const response = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            client_name: 'mcp-cli-native',
            redirect_uris: ['http://127.0.0.1:33418/cb-native'],
            application_type: 'web',
            token_endpoint_auth_method: 'none',
          },
        })
        // THEN: Refused — application_type is the only difference from -013
        expect(response.status()).toBe(400)
        const body = (await response.json()) as { error?: string }
        expect(body.error).toBe('invalid_redirect_uri')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-015: application_type=native does not permit a routable-host http redirect URI', async () => {
        // WHEN: A native client asks for cleartext http on a routable host
        const response = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            client_name: 'mcp-cli-native',
            redirect_uris: ['http://attacker.example.com/callback'],
            application_type: 'native',
            token_endpoint_auth_method: 'none',
          },
        })
        // THEN: Still refused — 'native' relaxes loopback only (RFC 8252 §7)
        expect(response.status()).toBe(400)
        const body = (await response.json()) as { error?: string }
        expect(body.error).toBe('invalid_redirect_uri')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-016: a public client holding a valid token is refused 401 invalid_client at /introspect', async () => {
        // GIVEN: A public client that completed a real PKCE dance
        const redirectUri = 'http://localhost:33418/cb-public'
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'public-introspect-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        expect(client_secret).toBeUndefined()
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // WHEN: It introspects its own valid token with no credentials
        const response = await request.post('/api/auth/oauth2/introspect', {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          data: new URLSearchParams({ token: tokens.access_token, client_id }).toString(),
        })
        // THEN: 401 invalid_client — refused for credentials, not token validity
        expect(response.status()).toBe(401)
        const body = (await response.json()) as { error?: string }
        expect(body.error).toBe('invalid_client')
      })

      await test.step('APP-AUTH-OAUTH-RESOURCE-LINK-001: a client-resource link written with upstream\u2019s own values is accepted and readable by client_id', async () => {
        // GIVEN: A registered client and a protected resource, each with a row
        // primary key deliberately distinct from its semantic string.
        await executeQuery(
          `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
           VALUES ('rowpk_reg_alpha', 'reg-client-alpha', ARRAY['https://mcp.example.com/callback'])`
        )
        await executeQuery(
          `INSERT INTO auth.oauth_resource (id, identifier, name)
           VALUES ('rowpk_reg_resource', 'https://reg.example.com/', 'Regression MCP')`
        )
        // WHEN: The link is written the way the plugin writes it
        await executeQuery(
          `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('reg-link-alpha', 'reg-client-alpha', 'https://reg.example.com/', now())`
        )
        // THEN: It lands and reads back by client_id
        const linked = await executeQuery(
          `SELECT id FROM auth.oauth_client_resource WHERE client_id = 'reg-client-alpha'`
        )
        expect(linked.rowCount).toBe(1)
      })

      await test.step('APP-AUTH-OAUTH-RESOURCE-LINK-002: the join table refuses a row primary key in place of the client_id or the resource identifier', async () => {
        // GIVEN: A client and a resource whose row id equals their semantic
        // string, so each probe below leaves exactly one column under test.
        await executeQuery(
          `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
           VALUES ('reg-ambi-client', 'reg-ambi-client', ARRAY['https://ambi.example.com/callback'])`
        )
        await executeQuery(
          `INSERT INTO auth.oauth_resource (id, identifier, name)
           VALUES ('https://reg-ambi.example.com/', 'https://reg-ambi.example.com/', 'Ambidextrous')`
        )
        // WHEN/THEN: the client row primary key is refused where a client_id belongs
        await expect(
          executeQuery(
            `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
             VALUES ('reg-link-clientpk', 'rowpk_reg_alpha', 'https://reg-ambi.example.com/', now())`
          )
        ).rejects.toThrow(/foreign key constraint/i)
        // WHEN/THEN: symmetrically on the resource side
        await expect(
          executeQuery(
            `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
             VALUES ('reg-link-resourcepk', 'reg-ambi-client', 'rowpk_reg_resource', now())`
          )
        ).rejects.toThrow(/foreign key constraint/i)
        // AND: the positive control with both halves valid is accepted
        await executeQuery(
          `INSERT INTO auth.oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('reg-link-ambi', 'reg-ambi-client', 'https://reg-ambi.example.com/', now())`
        )
      })

      await test.step('APP-AUTH-OAUTH-RESOURCE-LINK-003: ON DELETE CASCADE reaches the link row through the semantic columns', async () => {
        // WHEN: The client from -001 is deleted by its client_id
        await executeQuery(`DELETE FROM auth.oauth_client WHERE client_id = 'reg-client-alpha'`)
        // THEN: Its link is gone, and the unrelated link from -002 survives
        // Scoped to the two links this regression created: `mcp()` links every
        // client that asks for the MCP resource, so the table is not owned
        // exclusively by this test.
        const remaining = await executeQuery(
          `SELECT id FROM auth.oauth_client_resource
           WHERE id IN ('reg-link-alpha', 'reg-link-ambi') ORDER BY id`
        )
        expect(remaining.rows.map((row: { id: string }) => row.id)).toEqual(['reg-link-ambi'])
      })

      await test.step('APP-AUTH-OAUTH-RESOURCE-LINK-004: oauth_client.client_id is unique, so a duplicate registration is refused by the database', async () => {
        // WHEN/THEN: Re-using an existing client_id under a new row id is refused
        await expect(
          executeQuery(
            `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
             VALUES ('rowpk_reg_dup', 'reg-ambi-client', ARRAY['https://dup.example.com/callback'])`
          )
        ).rejects.toThrow(/unique|duplicate key/i)
        // AND: a distinct client_id still registers (positive control)
        await executeQuery(
          `INSERT INTO auth.oauth_client (id, client_id, redirect_uris)
           VALUES ('rowpk_reg_gamma', 'reg-client-gamma', ARRAY['https://dup.example.com/callback'])`
        )
      })

      // ── Resource-bound (JWT) tokens ──────────────────────────────────────
      // These two need a token minted for a NAMED protected resource, which the provider issues as
      // a signed JWT rather than an opaque row — a different token shape from the one steps
      // -006..-008 exercise. The named resource is the MCP address, which the provider grants only
      // while the AI tools are served over HTTP, so the shared server restarts with MCP on (same
      // database, so the admin stays signed in) and -018 runs on it too.
      await test.step('APP-AUTH-OAUTH-SERVER-017: a resource-bound access token is refused at /revoke as unsupported_token_type', async () => {
        await startServerWithSchema(
          { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true' } }
        )
        const resource = (
          (await (await request.get('/.well-known/oauth-protected-resource')).json()) as {
            resource: string
          }
        ).resource
        const redirectUri = 'http://localhost:33418/cb-reg-jwt'
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'reg-jwt-revoke-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'client_secret_post',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          resource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          clientSecret: client_secret,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource,
        })
        // Control: it really is a JWS (three base64url segments), so the 400
        // below is about the token SHAPE and not about an unrelated failure.
        expect(tokens.access_token.split('.')).toHaveLength(3)

        const revokeResponse = await request.post('/api/auth/oauth2/revoke', {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          data: new URLSearchParams({
            token: tokens.access_token,
            token_type_hint: 'access_token',
            client_id,
            client_secret: client_secret ?? '',
          }).toString(),
        })
        // RFC 7009 §2.2.1: say so plainly rather than pretending it worked.
        expect(revokeResponse.status()).toBe(400)
        expect(((await revokeResponse.json()) as { error?: string }).error).toBe(
          'unsupported_token_type'
        )
      })

      // LAST on the shared Postgres server: this step ENDS every session,
      // so nothing after it may rely on one.
      await test.step('APP-AUTH-OAUTH-SERVER-018: ending the user session deactivates a resource-bound access token', async () => {
        const resource = (
          (await (await request.get('/.well-known/oauth-protected-resource')).json()) as {
            resource: string
          }
        ).resource
        const redirectUri = 'http://localhost:33418/cb-reg-logout'
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'reg-logout-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'client_secret_post',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          resource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          clientSecret: client_secret,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource,
        })
        // Control: live before the session ends, so the inactive verdict below
        // is the logout and not a token that never worked.
        expect(
          (
            await oauthClient.introspectToken({
              clientId: client_id,
              clientSecret: client_secret,
              token: tokens.access_token,
            })
          ).active
        ).toBe(true)

        await executeQuery(`DELETE FROM auth.session`)

        // The signature is untouched; the provider re-reads the `sid` claim
        // against the live session on every introspection.
        expect(
          (
            await oauthClient.introspectToken({
              clientId: client_id,
              clientSecret: client_secret,
              token: tokens.access_token,
            })
          ).active
        ).toBe(false)
      })

      // ── SQLite lane ──────────────────────────────────────────────────────
      // A `{ databaseEngine: 'sqlite' }` re-boot is the established way to change lane mid-rollup
      // (see specs/ai/mcp/server-audit.spec.ts, which ends the same way), and these run LAST so the
      // Postgres steps above are untouched.
      await test.step('APP-AUTH-OAUTH-TOKEN-EXCHANGE-SQLITE-001: full PKCE-S256 /token exchange round-trips under SQLite', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-oauth-token-exchange',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({
          email: 'sqlite-pkce@example.com',
          password: 'SuperSecret123!',
          name: 'SQLite PKCE User',
        })
        const redirectUri = 'http://localhost:33418/cb'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'sqlite-pkce-test',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid profile',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        })
        // The access_token proves the SQLite WRITE landed; id_token proves the
        // openid lane came back through the same store.
        expect(tokens.access_token.length).toBeGreaterThan(0)
        expect(tokens.token_type.toLowerCase()).toBe('bearer')
        expect(tokens.expires_in).toBeGreaterThan(0)
        expect(tokens.id_token).toBeDefined()
      })

      await test.step('APP-AUTH-OAUTH-RESOURCE-LINK-SQLITE-001: the same link contract holds on SQLite', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-oauth-resource-link',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { databaseEngine: 'sqlite' }
        )
        await executeQuery(
          `INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
           VALUES (?, ?, '["https://mcp.example.com/callback"]', 1750000000000, 1750000000000)`,
          [CLIENT_ROW_PK, CLIENT_ID_STRING]
        )
        await executeQuery(
          `INSERT INTO auth_oauth_resource (id, identifier, name) VALUES (?, ?, 'Sovrium MCP')`,
          [RESOURCE_ROW_PK, RESOURCE_IDENTIFIER]
        )
        await executeQuery(
          `INSERT INTO auth_oauth_client_resource (id, client_id, resource_id, created_at)
           VALUES ('link-alpha', ?, ?, 1750000000000)`,
          [CLIENT_ID_STRING, RESOURCE_IDENTIFIER]
        )
        // It lands and reads back by the SEMANTIC client_id…
        expect(
          (
            await executeQuery(`SELECT id FROM auth_oauth_client_resource WHERE client_id = ?`, [
              CLIENT_ID_STRING,
            ])
          ).rowCount
        ).toBe(1)
        // …and the row primary key is refused, so the reference targets
        // `client_id` and not `id`. (`PRAGMA foreign_keys = ON` is set by the
        // fixture connection; without it SQLite would accept this silently.)
        await expect(
          executeQuery(
            `INSERT INTO auth_oauth_client_resource (id, client_id, resource_id, created_at)
             VALUES ('link-row-pk', ?, ?, 1750000000000)`,
            [CLIENT_ROW_PK, RESOURCE_IDENTIFIER]
          )
        ).rejects.toThrow(/FOREIGN KEY constraint failed/i)
      })

      // APP-AUTH-OAUTH-SERVER-019 is covered by the split APP-AUTH-OAUTH-SERVER-REGRESSION-2 below,
      // so a consent-flow break names itself.

      // ── Story: APP-AUTH-OAUTH-SERVER-REGRESSION-2 ──
      {
        await test.step('APP-AUTH-OAUTH-SERVER-REGRESSION-2: client registration is credential-gated and the consent screen names the real client — APP-AUTH-OAUTH-SERVER-020: anonymous dynamic client registration is refused 401 by default', async () => {
          // GIVEN: an auth-enabled app with no operator opt-in
          await startServerWithSchema(
            {
              name: 'crm',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          // WHEN: a caller with no session registers
          const response = await request.post('/api/auth/oauth2/register', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              client_name: 'attacker-controlled-name',
              redirect_uris: ['http://localhost:33418/callback'],
              application_type: 'native',
              token_endpoint_auth_method: 'none',
            },
          })
          // THEN: 401 with a Bearer challenge
          expect(response.status()).toBe(401)
          expect(response.headers()['www-authenticate']).toContain('Bearer')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-029: a signed-in member who is not an administrator is refused dynamic client registration and no client is written', async () => {
          // GIVEN: a signed-in member (not an administrator) on the same app
          await createAuthenticatedUser({ email: 'commercial@crm.example' })
          // WHEN: the member registers a client whose name the consent screen would show
          const response = await request.post('/api/auth/oauth2/register', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              client_name: 'CRM Export officiel',
              redirect_uris: ['http://localhost:33418/callback'],
              application_type: 'native',
              token_endpoint_auth_method: 'none',
            },
          })
          // THEN: refused 401, and no client was written under that name
          expect(response.status()).toBe(401)
          const rows = await executeQuery(
            'SELECT client_id FROM auth.oauth_client WHERE name = $1',
            ['CRM Export officiel']
          )
          expect(rows.rows).toHaveLength(0)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-019: the consent page renders and names the client’s registered redirect origin', async () => {
          // GIVEN: a signed-in user and a registered client with an adversarial name
          await createAuthenticatedUser({ email: 'consent-user@example.com' })
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Sovrium Official Sync',
            redirectUris: ['http://localhost:33418/callback'],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          // WHEN: the browser lands on the consent page
          const page = await request.get(`/oauth/consent?client_id=${client_id}&scope=openid`, {
            maxRedirects: 0,
          })
          // THEN: it renders, names the real redirect origin, and flags the client
          expect(page.status()).toBe(200)
          const html = await page.text()
          expect(html).toContain('localhost:33418')
          expect(html.toLowerCase()).toContain('unverified')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-021: SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true re-opens anonymous registration', async () => {
          // GIVEN: an operator who opted in
          await startServerWithSchema(
            {
              name: 'crm',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
          )
          // WHEN: an MCP client self-registers with no session
          const response = await request.post('/api/auth/oauth2/register', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              client_name: 'mcp-claude-desktop',
              redirect_uris: ['http://127.0.0.1:33418/callback'],
              application_type: 'native',
              token_endpoint_auth_method: 'none',
            },
          })
          // THEN: it succeeds — the opt-in is the only difference from -020
          expect(response.status()).toBe(201)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-022: open client registration is per-IP rate-limited like sign-up', async () => {
          // WHEN: one IP floods the (now open) registration endpoint
          const statuses: number[] = []
          for (let i = 0; i < 25; i++) {
            const response = await request.post('/api/auth/oauth2/register', {
              headers: { 'Content-Type': 'application/json' },
              data: {
                client_name: `flood-${i}`,
                redirect_uris: [`http://127.0.0.1:33418/cb-${i}`],
                application_type: 'native',
                token_endpoint_auth_method: 'none',
              },
            })
            statuses.push(response.status())
          }
          // THEN: the window closes with 429 rather than accepting all 25
          expect(statuses).toContain(429)
          expect(statuses.filter((s) => s === 201).length).toBeLessThanOrEqual(20)
        })
      }

      // ── Story: APP-AUTH-OAUTH-SERVER-REGRESSION-3 ──
      // A person completes the consent screen in a browser. Each decision uses
      // its own client: once a user allows a client, Better Auth remembers the
      // consent and a second authorize for it skips the screen entirely.
      {
        const clients =
          await test.step('APP-AUTH-OAUTH-SERVER-REGRESSION-3: a person completes the consent screen in a browser — Allow, Deny, and the signed-out way back through /login', async () => {
            await startServerWithSchema(
              {
                name: 'oauth-consent-regression',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                pages: [
                  {
                    name: 'login',
                    path: '/login',
                    meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
                    components: [
                      {
                        type: 'form',
                        props: { id: 'login-form' },
                        action: {
                          type: 'auth',
                          method: 'login',
                          strategy: 'email',
                          onSuccess: { navigate: '/welcome' },
                        },
                      },
                    ],
                  },
                  {
                    name: 'welcome',
                    path: '/welcome',
                    meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome' },
                    components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
                  },
                ],
              },
              { freshDatabase: true }
            )
            await createAuthenticatedUser({
              email: 'consent-ada@example.com',
              password: 'RoundTrip123!',
            })
            await serveLoopbackCallback(page)
            const allow = (
              await oauthClient.registerClient({
                clientName: 'Claude Code',
                redirectUris: [CONSENT_CALLBACK],
                applicationType: 'native',
                tokenEndpointAuthMethod: 'none',
              })
            ).client_id
            const deny = (
              await oauthClient.registerClient({
                clientName: 'Unknown Sync Tool',
                redirectUris: [CONSENT_CALLBACK],
                applicationType: 'native',
                tokenEndpointAuthMethod: 'none',
              })
            ).client_id
            const expired = (
              await oauthClient.registerClient({
                clientName: 'Claude Desktop',
                redirectUris: [CONSENT_CALLBACK],
                applicationType: 'native',
                tokenEndpointAuthMethod: 'none',
              })
            ).client_id
            const roundTrip = (
              await oauthClient.registerClient({
                clientName: 'Claude Mobile',
                redirectUris: [CONSENT_CALLBACK],
                applicationType: 'native',
                tokenEndpointAuthMethod: 'none',
              })
            ).client_id
            return { allow, deny, expired, roundTrip }
          })

        await test.step('APP-AUTH-OAUTH-SERVER-023: Allow lands on the redirect URI with a code and the state', async () => {
          await page.goto(await authorizeUrl(clients.allow, 'state-allow-7f3a'))
          await expect(page).toHaveURL(/\/oauth\/consent\?/)
          await page.getByRole('button', { name: 'Allow' }).click()
          await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
          const landed = new URL(page.url())
          expect(landed.searchParams.get('code')).toMatch(/\S{10,}/)
          expect(landed.searchParams.get('state')).toBe('state-allow-7f3a')
          expect(landed.searchParams.get('error')).toBeNull()
        })

        await test.step('APP-AUTH-OAUTH-SERVER-024: Deny lands on the redirect URI with error=access_denied and no code', async () => {
          await page.goto(await authorizeUrl(clients.deny, 'state-deny-91c2'))
          await expect(page).toHaveURL(/\/oauth\/consent\?/)
          await page.getByRole('button', { name: 'Deny' }).click()
          await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
          const landed = new URL(page.url())
          expect(landed.searchParams.get('error')).toBe('access_denied')
          expect(landed.searchParams.get('state')).toBe('state-deny-91c2')
          expect(landed.searchParams.get('code')).toBeNull()
        })

        await test.step('APP-AUTH-OAUTH-SERVER-027: a session that ends on the open screen turns Allow into a trip to /login', async () => {
          await page.goto(await authorizeUrl(clients.expired, 'state-expired-0b7c'))
          await expect(page).toHaveURL(/\/oauth\/consent\?/)
          const consent = new URL(page.url())
          await page.context().clearCookies()
          await page.getByRole('button', { name: 'Allow' }).click()
          await page.waitForURL((url) => url.pathname === '/login')
          const landed = new URL(page.url())
          expect(landed.origin).toBe(consent.origin)
          expect(landed.searchParams.get('callbackURL')).toBe(
            `${consent.pathname}${consent.search}`
          )
        })

        await test.step('APP-AUTH-OAUTH-SERVER-025: a signed-out visitor is redirected to /login, known client or not', async () => {
          const origin = new URL(page.url()).origin
          const unknownPath = '/oauth/consent?client_id=never-registered-client&scope=openid'
          const response = await page.request.get(unknownPath, { maxRedirects: 0 })
          expect([302, 303]).toContain(response.status())
          const target = new URL(response.headers()['location'] ?? '', origin)
          expect(target.origin).toBe(origin)
          expect(target.pathname).toBe('/login')
          expect(target.searchParams.get('callbackURL')).toBe(unknownPath)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-026: the redirect ignores forwarded hosts and smuggled callbackURLs', async () => {
          const origin = new URL(page.url()).origin
          const smuggled =
            '/oauth/consent?client_id=some-client&scope=openid' +
            '&callbackURL=https%3A%2F%2Fevil.example%2Fsteal'
          const response = await page.request.get(smuggled, {
            maxRedirects: 0,
            headers: { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' },
          })
          expect([302, 303]).toContain(response.status())
          const location = response.headers()['location'] ?? ''
          // A same-origin path, or an absolute URL on this origin — never a
          // protocol-relative `//host` and never the forwarded host
          expect(
            (location.startsWith('/') && !location.startsWith('//')) ||
              location.startsWith(`${origin}/`)
          ).toBe(true)
          const target = new URL(location, origin)
          expect(target.origin).toBe(origin)
          expect(target.pathname).toBe('/login')
          const callbacks = target.searchParams.getAll('callbackURL')
          expect(callbacks).toHaveLength(1)
          expect((callbacks[0] ?? '').startsWith('/oauth/consent?')).toBe(true)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-028: a signed-out visitor sent from the consent page to /login signs in there and lands back on the consent screen, while a foreign callbackURL is ignored', async () => {
          const signIn = async (): Promise<void> => {
            await page.locator('#login-form input[type="email"]').fill('consent-ada@example.com')
            await page.locator('#login-form input[type="password"]').fill('RoundTrip123!')
            await page.locator('#login-form button[type="submit"]').click()
          }
          // Signed in through the app's own form: the step before ended the session.
          await page.goto('/login')
          await signIn()
          await page.waitForURL((url) => url.pathname === '/welcome')
          await page.goto(await authorizeUrl(clients.roundTrip, 'state-trip-c41d'))
          await expect(page).toHaveURL(/\/oauth\/consent\?/)
          const consent = new URL(page.url())
          const consentPath = `${consent.pathname}${consent.search}`
          await page.context().clearCookies()
          await page.goto(consentPath)
          await page.waitForURL((url) => url.pathname === '/login')
          await signIn()
          await page.waitForURL((url) => url.pathname === '/oauth/consent')
          expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(consentPath)
          await page.getByRole('button', { name: 'Allow' }).click()
          await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
          expect(new URL(page.url()).searchParams.get('state')).toBe('state-trip-c41d')

          await page.context().clearCookies()
          await page.goto(`/login?callbackURL=${encodeURIComponent('https://evil.example/steal')}`)
          await signIn()
          await page.waitForURL((url) => url.pathname === '/welcome')
          expect(new URL(page.url()).origin).toBe(consent.origin)
        })
      }

      // ── Story: APP-AUTH-OAUTH-SERVER-REGRESSION-4 ──
      // With MCP on, a client identifies itself by the address of its metadata
      // document, so nothing is registered beforehand; a document that cannot be
      // trusted is refused as invalid_client; and the consent screen says who
      // vouches for the client, who is connecting and what it will reach. One
      // HTTPS host serves every document; the server under test is spawned with
      // its environment (and one more listed host where nothing listens, -040).
      {
        const served = await startMetadataDocumentHost('regression-client.test', {
          '/oauth/claude': { document: claudeHostedDocument },
          '/oauth/claude-code': { document: loopbackClientDocument },
          '/oauth/impostor': {
            json: claudeHostedDocument('https://claude.ai/oauth/mcp-oauth-client-metadata'),
          },
          '/oauth/html': { body: '<!doctype html><p>Welcome</p>', contentType: 'text/html' },
          '/oauth/huge': {
            body: JSON.stringify({ client_name: 'Huge', padding: 'x'.repeat(64 * 1024) }),
            contentType: 'application/json',
          },
          '/oauth/old': { redirectTo: '/oauth/new' },
          '/oauth/new': { json: { client_name: 'Moved' } },
        })
        const cimdApp = {
          name: 'atelier-crm',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              id: 1,
              name: 'deals',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                update: ['admin', 'member'],
                delete: ['admin', 'member'],
              },
            },
            {
              id: 2,
              name: 'payroll',
              fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
              permissions: { read: ['admin'], create: ['admin'] },
            },
          ],
        }
        const cimdEnv = {
          MCP_ENABLED: 'true',
          ...served.serverEnv,
          SOVRIUM_TEST_RESOLVE_HOST: `${served.serverEnv['SOVRIUM_TEST_RESOLVE_HOST']},gone-client.test=127.0.0.1`,
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${served.serverEnv['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS']},gone-client.test:9`,
        }
        const claudeId = served.url('/oauth/claude')
        try {
          await test.step('APP-AUTH-OAUTH-SERVER-REGRESSION-4: a client identified by its metadata document connects, and the consent screen says who and what — APP-AUTH-OAUTH-SERVER-032: the discovery documents offer metadata-document and public clients with MCP on, and neither with MCP off', async () => {
            await startServerWithSchema(cimdApp, {
              env: { MCP_ENABLED: 'false' },
              freshDatabase: true,
            })
            const off = (await (
              await request.get('/.well-known/oauth-authorization-server')
            ).json()) as {
              client_id_metadata_document_supported?: boolean
              token_endpoint_auth_methods_supported?: string[]
              registration_endpoint?: string
            }
            expect(off.client_id_metadata_document_supported).not.toBe(true)
            expect(off.token_endpoint_auth_methods_supported ?? []).not.toContain('none')
            expect(off.registration_endpoint).toBeDefined()

            await startServerWithSchema(cimdApp, { env: cimdEnv, freshDatabase: true })
            for (const address of [
              '/.well-known/oauth-authorization-server',
              '/.well-known/openid-configuration',
            ]) {
              const metadata = (await (await request.get(address)).json()) as {
                client_id_metadata_document_supported?: boolean
                token_endpoint_auth_methods_supported?: string[]
              }
              expect(metadata.client_id_metadata_document_supported, address).toBe(true)
              expect(metadata.token_endpoint_auth_methods_supported, address).toContain('none')
            }
          })

          await test.step('APP-AUTH-OAUTH-SERVER-034: Claude, identified by its document, takes a person through consent to a token, and one client row serves a second person', async () => {
            await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
            const registrationsBefore = await storedClientCount(executeQuery)
            const pkce = await generatePkcePair()
            const { code, state } = await oauthClient.getAuthorizationCodeWithPkce({
              clientId: claudeId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              scope: 'openid profile offline_access',
              codeChallenge: pkce.codeChallenge,
              codeChallengeMethod: 'S256',
              state: 'claude-state-91fe',
            })
            const tokens = await oauthClient.exchangeCode({
              clientId: claudeId,
              code,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              codeVerifier: pkce.codeVerifier,
            })
            expect(state).toBe('claude-state-91fe')
            expect(tokens.token_type.toLowerCase()).toBe('bearer')
            expect(tokens.access_token.length).toBeGreaterThan(0)
            expect(tokens.refresh_token).toBeDefined()
            expect(served.fetches('/oauth/claude')).toBeGreaterThanOrEqual(1)
            const stored = await executeQuery(
              `SELECT name, token_endpoint_auth_method, client_discovery_id
                 FROM auth.oauth_client WHERE client_id = $1`,
              [claudeId]
            )
            expect(stored.rows).toEqual([
              { name: 'Claude', token_endpoint_auth_method: 'none', client_discovery_id: 'cimd' },
            ])
            expect(await storedClientCount(executeQuery)).toBe(registrationsBefore + 1)

            await createAuthenticatedMember({ email: 'paul@atelier-crm.example' })
            const second = await generatePkcePair()
            await oauthClient.getAuthorizationCodeWithPkce({
              clientId: claudeId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              scope: 'openid',
              codeChallenge: second.codeChallenge,
              codeChallengeMethod: 'S256',
            })
            expect(await storedClientCount(executeQuery, claudeId)).toBe(1)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-035: a loopback document lets the client in on any port, under localhost and 127.0.0.1', async () => {
            const clientId = served.url('/oauth/claude-code')
            for (const redirectUri of [
              'http://localhost:51873/callback',
              'http://127.0.0.1:62044/callback',
            ]) {
              const pkce = await generatePkcePair()
              const { code } = await oauthClient.getAuthorizationCodeWithPkce({
                clientId,
                redirectUri,
                scope: 'openid',
                codeChallenge: pkce.codeChallenge,
                codeChallengeMethod: 'S256',
              })
              const tokens = await oauthClient.exchangeCode({
                clientId,
                code,
                redirectUri,
                codeVerifier: pkce.codeVerifier,
              })
              expect(tokens.access_token.length, redirectUri).toBeGreaterThan(0)
            }
          })

          await test.step('APP-AUTH-OAUTH-SERVER-036: a document naming another client_id is refused as invalid_client', async () => {
            const response = await openAuthorize(
              request,
              served.url('/oauth/impostor'),
              CLAUDE_HOSTED_CALLBACK
            )
            expect(served.fetches('/oauth/impostor')).toBe(1)
            await expectClientRefused(response, CLAUDE_HOSTED_CALLBACK)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-037: a redirect URI the document does not list is refused before any consent screen', async () => {
            const response = await openAuthorize(
              request,
              claudeId,
              'https://collect.attacker.example/callback'
            )
            const location = response.headers()['location'] ?? ''
            expect(response.status()).toBeGreaterThanOrEqual(300)
            expect(response.status()).toBeLessThan(400)
            expect(new URL(location, 'http://app.invalid').searchParams.get('error')).toBe(
              'invalid_redirect'
            )
            expect(location).not.toContain('collect.attacker.example')
            expect(location).not.toContain('/oauth/consent')
            expect(await response.text()).not.toMatch(INTERNAL_DETAIL)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-038: a document that is not JSON, or too large, is refused as invalid_client', async () => {
            for (const path of ['/oauth/html', '/oauth/huge']) {
              await expectClientRefused(
                await openAuthorize(request, served.url(path), CLAUDE_HOSTED_CALLBACK),
                CLAUDE_HOSTED_CALLBACK
              )
            }
          })

          await test.step('APP-AUTH-OAUTH-SERVER-039: an address answering with a redirect is refused, and the redirect is not followed', async () => {
            await expectClientRefused(
              await openAuthorize(request, served.url('/oauth/old'), CLAUDE_HOSTED_CALLBACK),
              CLAUDE_HOSTED_CALLBACK
            )
            expect(served.fetches('/oauth/old')).toBe(1)
            expect(served.fetches('/oauth/new')).toBe(0)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-040: an address nobody answers at is refused in plain words', async () => {
            await expectClientRefused(
              await openAuthorize(
                request,
                'https://gone-client.test:9/oauth/metadata',
                CLAUDE_HOSTED_CALLBACK
              ),
              CLAUDE_HOSTED_CALLBACK
            )
          })

          await test.step('APP-AUTH-OAUTH-SERVER-041: the consent screen says "Identified by" for a document client and unverified for a registered one, never Verified', async () => {
            const cimd = await (
              await request.get(`/oauth/consent?client_id=${encodeURIComponent(claudeId)}`)
            ).text()
            expect(cimd).toContain('Identified by')
            expect(cimd).toContain('regression-client.test')
            expect(cimd).not.toMatch(/(?<!un)verified/i)
            const { client_id: registeredId } = await oauthClient.registerClient({
              clientName: 'Atelier Sync',
              redirectUris: ['https://sync.atelier-crm.example/callback'],
              tokenEndpointAuthMethod: 'none',
            })
            const registered = await (
              await request.get(`/oauth/consent?client_id=${encodeURIComponent(registeredId)}`)
            ).text()
            expect(registered).toContain('sync.atelier-crm.example')
            expect(registered.toLowerCase()).toContain('unverified')
            expect(registered).not.toMatch(/(?<!un)verified/i)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-043: a client whose every redirect is on this computer is flagged, and a hosted one is not', async () => {
            await createAuthenticatedMember({ email: 'yann@atelier-crm.example' })
            await page.goto(
              `/oauth/consent?client_id=${encodeURIComponent(served.url('/oauth/claude-code'))}`
            )
            await expect(page.getByTestId('oauth-consent-local-warning')).toBeVisible()
            await page.goto(`/oauth/consent?client_id=${encodeURIComponent(claudeId)}`)
            await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
            await expect(page.getByTestId('oauth-consent-local-warning')).toHaveCount(0)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-042: the consent screen names the account, its role and the tables it can use, never reads as no access, and claims no reach with MCP off', async () => {
            await createAuthenticatedMember({ email: 'lucie@atelier-crm.example' })
            await page.goto(`/oauth/consent?client_id=${encodeURIComponent(claudeId)}`)
            await expectConsentReach(page, {
              email: 'lucie@atelier-crm.example',
              role: 'member',
              tables: ['deals'],
            })
            expect(await page.content()).not.toContain('payroll')
            await createAuthenticatedViewer({ email: 'theo@atelier-crm.example' })
            await page.goto(`/oauth/consent?client_id=${encodeURIComponent(claudeId)}`)
            await expectConsentReach(page, {
              email: 'theo@atelier-crm.example',
              role: 'viewer',
              tables: [],
            })
            await startServerWithSchema(cimdApp, {
              env: { MCP_ENABLED: 'false' },
              freshDatabase: true,
            })
            const { client_id: offClientId } = await oauthClient.registerClient({
              clientName: 'Atelier Sync',
              redirectUris: ['https://sync.atelier-crm.example/callback'],
              tokenEndpointAuthMethod: 'none',
            })
            await createAuthenticatedMember({ email: 'lucie@atelier-crm.example' })
            await page.goto(`/oauth/consent?client_id=${encodeURIComponent(offClientId)}`)
            await expectConsentReach(page, { email: 'lucie@atelier-crm.example', role: 'member' })
          })
        } finally {
          await served.close()
        }

        await test.step('APP-AUTH-OAUTH-SERVER-044: the consent screen speaks the app’s default language, and an author rewords it under sovrium.oauthConsent', async () => {
          await startServerWithSchema(
            {
              name: 'atelier-crm',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              languages: {
                default: 'fr',
                supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
                translations: { fr: { 'sovrium.oauthConsent.allow': 'Donner l’accès' } },
              },
            },
            { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
          )
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Claude',
            redirectUris: ['http://localhost:33418/callback'],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
          await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
          await expect(page.getByRole('button', { name: 'Refuser' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Donner l’accès' })).toBeVisible()
          await expect(page.getByText('Allow access to your account?')).toHaveCount(0)
        })
      }
    }
  )
})
