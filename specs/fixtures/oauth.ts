/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { APIRequestContext } from '@playwright/test'

/**
 * OAuth 2.1 / OIDC Test Helper for E2E Testing
 *
 * Wraps Playwright's `request` to drive a Sovrium-mounted Better Auth
 * `oauth-provider` plugin through the standard OAuth 2.1 + OIDC 1.0 flows
 * without each spec duplicating ~10-15 lines of wire-format glue per test.
 *
 * Plugin endpoints exercised (all under `/api/auth/oauth2/*` per Better
 * Auth's canonical paths):
 *
 * - `POST /api/auth/oauth2/register`   — RFC 7591 Dynamic Client Registration
 * - `GET  /api/auth/oauth2/authorize`  — OAuth 2.1 authorization (PKCE-S256)
 * - `POST /api/auth/oauth2/token`      — Token endpoint (authorization_code, refresh_token)
 * - `POST /api/auth/oauth2/revoke`     — RFC 7009 token revocation
 * - `POST /api/auth/oauth2/introspect` — RFC 7662 token introspection
 * - `GET  /api/auth/oauth2/userinfo`   — OIDC UserInfo
 *
 * Plus Sovrium's RFC 9728 protected-resource metadata:
 *
 * - `GET /.well-known/oauth-protected-resource`
 *
 * Per-spec usage:
 *
 * ```typescript
 * test.fixme('APP-AUTH-OAUTH-SERVER-...', { tag: ['@spec', '@domain:auth'] }, async ({
 *   startServerWithSchema, oauthClient,
 * }) => {
 *   await startServerWithSchema({
 *     name: 'crm',
 *     auth: { strategies: [{ type: 'emailAndPassword' }] },
 *   })
 *   const { client_id } = await oauthClient.registerClient({
 *     redirectUris: ['http://localhost:33418/cb'],
 *     clientName: 'mcp-claude-desktop',
 *     applicationType: 'native', // required for http loopback redirect URIs
 *   })
 *   expect(client_id).toBeDefined()
 * })
 * ```
 *
 * The fixture exposes intent-level methods. Specs that need to assert
 * specific HTTP status codes / headers (e.g. RFC 9728 WWW-Authenticate
 * shape) should fall back to raw `request.get(...)` / `request.post(...)`.
 */

// ---------------------------------------------------------------------------
// Plugin response shapes (subset; non-exhaustive — only fields specs assert on)
// ---------------------------------------------------------------------------

/**
 * Response from `POST /api/auth/oauth2/register` (RFC 7591 §3.2.1).
 *
 * Per RFC 7591 a successful registration MUST return at least `client_id`.
 * Other fields are optional/conditional based on the registered
 * `token_endpoint_auth_method` (e.g. confidential clients receive
 * `client_secret`; public clients with PKCE do not).
 */
export interface OAuthRegistrationResponse {
  readonly client_id: string
  readonly client_secret?: string
  readonly client_id_issued_at?: number
  readonly client_secret_expires_at?: number
  readonly redirect_uris?: ReadonlyArray<string>
  readonly client_name?: string
  readonly token_endpoint_auth_method?: string
  readonly grant_types?: ReadonlyArray<string>
}

/**
 * Response from `POST /api/auth/oauth2/token` (OAuth 2.1 / OIDC).
 *
 * `id_token` is only present when the client requested the `openid` scope
 * during authorization. `refresh_token` is only present when `offline_access`
 * was granted.
 */
export interface OAuthTokenResponse {
  readonly access_token: string
  readonly token_type: string // 'Bearer'
  readonly expires_in: number
  readonly refresh_token?: string
  readonly id_token?: string
  readonly scope?: string
}

/**
 * Response from `POST /api/auth/oauth2/introspect` (RFC 7662 §2.2).
 *
 * `active` is the only required field. When `active=false`, all other
 * fields MUST be absent (RFC 7662 §2.2). When `active=true`, common
 * fields include `sub` (user id), `client_id`, `scope`, `exp`, `iat`,
 * and `aud` (resource indicator from RFC 8707).
 */
export interface OAuthIntrospectResponse {
  readonly active: boolean
  readonly sub?: string
  readonly scope?: string
  readonly client_id?: string
  readonly exp?: number
  readonly iat?: number
  readonly aud?: string | ReadonlyArray<string>
  readonly token_type?: string
}

/**
 * Response from `GET /api/auth/oauth2/userinfo` (OIDC §5.3.2).
 *
 * `sub` is required; other claims depend on the granted scopes
 * (`profile`, `email`, etc.).
 */
export interface OidcUserInfoResponse {
  readonly sub: string
  readonly name?: string
  readonly email?: string
  readonly email_verified?: boolean
  readonly preferred_username?: string
}

// ---------------------------------------------------------------------------
// Method input types
// ---------------------------------------------------------------------------

export interface RegisterClientInput {
  readonly redirectUris: ReadonlyArray<string>
  readonly clientName?: string
  /**
   * OIDC Registration §2 `application_type`. Omitted, the AS defaults it to
   * `'web'`, and a `web` client may NOT use an `http` loopback redirect URI
   * (`localhost` / `127.0.0.1` / `[::1]`) — registration is refused 400
   * `invalid_redirect_uri`.
   *
   * MCP clients MUST send this (MCP 2026-07-28, Client Registration §
   * "Application Type and Redirect URI Constraints"); a CLI / desktop client
   * listening on loopback SHOULD send `'native'`.
   */
  readonly applicationType?: 'web' | 'native'
  readonly tokenEndpointAuthMethod?: 'none' | 'client_secret_basic' | 'client_secret_post'
  readonly grantTypes?: ReadonlyArray<'authorization_code' | 'refresh_token' | 'client_credentials'>
  readonly scope?: string
}

export interface AuthorizationCodePkceInput {
  readonly clientId: string
  readonly redirectUri: string
  readonly scope?: string
  readonly codeChallenge: string
  readonly codeChallengeMethod: 'S256' | 'plain'
  readonly state?: string
  readonly nonce?: string
  readonly resource?: string
  /**
   * The choice the person makes on the consent screen. Omitted means `'full'`
   * (read and change), which is what the specs about roles and tokens assume.
   * `null` posts no choice at all, as a tab opened before the screen asked or
   * a hand-made request would; the engine records that as read only.
   */
  readonly access?: 'read' | 'full' | null
  /**
   * The id of the organisation the person chooses on the consent screen, in an
   * app serving several (`auth.organizations`). Omitted, none is sent.
   */
  readonly organization?: string
}

export interface AuthorizationCodeResult {
  readonly code: string
  readonly state?: string
}

export interface ExchangeCodeInput {
  readonly clientId: string
  readonly clientSecret?: string
  readonly code: string
  readonly redirectUri: string
  readonly codeVerifier: string
  readonly resource?: string
}

export interface RevokeTokenInput {
  readonly clientId: string
  readonly clientSecret?: string
  readonly token: string
  readonly tokenTypeHint?: 'access_token' | 'refresh_token'
}

export interface IntrospectTokenInput {
  readonly clientId: string
  readonly clientSecret?: string
  readonly token: string
}

// ---------------------------------------------------------------------------
// Helper class
// ---------------------------------------------------------------------------

/**
 * Per-test OAuth client helper. Constructed by the `oauthClient` fixture in
 * `specs/fixtures.ts`; not instantiated directly from spec bodies.
 *
 * Method names follow OAuth/OIDC RFC terminology to keep specs readable
 * (`registerClient` for RFC 7591, `revokeToken` for RFC 7009, etc.).
 */
export class OAuthTestHelper {
  private readonly request: APIRequestContext
  private readonly adminRegistrar: (() => Promise<APIRequestContext>) | undefined

  /**
   * @param request - the test's own request context (its cookie jar is the
   *   spec's session).
   * @param adminRegistrar - yields a request context signed in as an ADMIN,
   *   in a cookie jar of its own. `registerClient` falls back to it when the
   *   AS refuses the spec's own session; see there.
   */
  constructor(request: APIRequestContext, adminRegistrar?: () => Promise<APIRequestContext>) {
    this.request = request
    this.adminRegistrar = adminRegistrar
  }

  /**
   * Dynamically register an OAuth client (RFC 7591).
   *
   * Returns `{ client_id, client_secret? }` plus any other registration
   * fields the AS chose to include. The client may then drive an
   * authorization-code flow with the returned credentials.
   *
   * WHO REGISTERS: the spec's own session first. When the AS refuses it (`401`, `403`
   * or `404` — registration closed to the caller's tier), the client is registered
   * through an admin-tier session in a separate cookie jar instead, so the spec's own
   * session is never touched and the specs that drive an OAuth flow do not depend on
   * who may register. A spec that TESTS who may register passes `{ as: 'caller' }` (no
   * fallback: the refusal throws) or posts to `/api/auth/oauth2/register` itself.
   */
  async registerClient(
    input: RegisterClientInput,
    options: { readonly as?: 'caller' } = {}
  ): Promise<OAuthRegistrationResponse> {
    const first = await this.postRegistration(this.request, input)
    const refused = [401, 403, 404].includes(first.status())
    const response =
      refused && options.as !== 'caller' && this.adminRegistrar !== undefined
        ? await this.postRegistration(await this.adminRegistrar(), input)
        : first

    if (response.status() !== 201 && response.status() !== 200) {
      const body = await response.text()
      throw new Error(
        `oauthClient.registerClient: expected 201/200 from /api/auth/oauth2/register, got ${response.status()}. Body: ${body}`
      )
    }

    return (await response.json()) as OAuthRegistrationResponse
  }

  private async postRegistration(request: APIRequestContext, input: RegisterClientInput) {
    return request.post('/api/auth/oauth2/register', {
      headers: { 'Content-Type': 'application/json' },
      data: {
        redirect_uris: input.redirectUris,
        ...(input.clientName !== undefined && { client_name: input.clientName }),
        ...(input.applicationType !== undefined && {
          application_type: input.applicationType,
        }),
        ...(input.tokenEndpointAuthMethod !== undefined && {
          token_endpoint_auth_method: input.tokenEndpointAuthMethod,
        }),
        ...(input.grantTypes !== undefined && { grant_types: input.grantTypes }),
        ...(input.scope !== undefined && { scope: input.scope }),
      },
    })
  }

  /**
   * Drive the authorization-code-with-PKCE flow and return the issued code.
   *
   * Walks `GET /api/auth/oauth2/authorize` with the supplied PKCE challenge,
   * follows the consent-page redirect (the AS may auto-consent for trusted
   * clients or expose a `?code=...` shortcut in test mode), and extracts the
   * authorization code from the final `redirect_uri` Location header or
   * URL.
   *
   * The current Better Auth `oauth-provider` plugin requires a logged-in
   * session before authorization succeeds. Specs are expected to call
   * `signUp()` / `signIn()` (or `createAuthenticatedUser()`) on the same
   * `request` context BEFORE invoking this helper, so the cookie jar carries
   * the session token to the authorize endpoint.
   *
   * If the AS responds with a 4xx (e.g. `error=invalid_request` for missing
   * PKCE), this method throws — specs that intend to assert error responses
   * should hit the endpoint directly via `request.get(...)` instead.
   */
  async getAuthorizationCodeWithPkce(
    input: AuthorizationCodePkceInput
  ): Promise<AuthorizationCodeResult> {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
      code_challenge: input.codeChallenge,
      code_challenge_method: input.codeChallengeMethod,
      ...(input.scope !== undefined && { scope: input.scope }),
      ...(input.state !== undefined && { state: input.state }),
      ...(input.nonce !== undefined && { nonce: input.nonce }),
      ...(input.resource !== undefined && { resource: input.resource }),
    })
    const response = await this.request.get(`/api/auth/oauth2/authorize?${params.toString()}`, {
      maxRedirects: 0, // Don't auto-follow; we want to inspect the Location header
    })

    const status = response.status()
    if (status < 300 || status >= 400) {
      const body = await response.text()
      throw new Error(
        `oauthClient.getAuthorizationCodeWithPkce: expected 30x redirect from /authorize, got ${status}. Body: ${body}`
      )
    }

    const location = response.headers()['location']
    if (location === undefined || location === '') {
      throw new Error('oauthClient.getAuthorizationCodeWithPkce: redirect Location header missing')
    }

    // The AS redirects to a consent page (/oauth/consent?<signed_params>)
    // before issuing the authorization code, so this fixture POSTs the consent
    // API to accept and receive the code redirect. It sends the person's
    // `access` choice (`'full'` unless the spec says otherwise): a POST without
    // one is recorded as read only.
    //
    // The specs on this fixture are about token issuance, not the consent page, which
    // it does not open: APP-AUTH-OAUTH-SERVER-019 in
    // `specs/authentication/oauth-server.spec.ts` proves the page.
    const locationUrl = new URL(location, 'http://localhost')
    if (locationUrl.pathname === '/oauth/consent') {
      // The entire query string (including `sig` and `exp`) is the `oauth_query`
      // that the consent endpoint's before-hook uses to reconstruct oAuthState.
      const oauthQuery = locationUrl.search.slice(1) // strip leading '?'

      const consentResponse = await this.request.post('/api/auth/oauth2/consent', {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        data: {
          accept: true,
          oauth_query: oauthQuery,
          ...(input.access !== null && { access: input.access ?? 'full' }),
          ...(input.organization !== undefined && { organization: input.organization }),
        },
      })

      if (consentResponse.status() !== 200) {
        const body = await consentResponse.text()
        throw new Error(
          `oauthClient.getAuthorizationCodeWithPkce: consent POST failed with ${consentResponse.status()}. Body: ${body}`
        )
      }

      const consentJson = (await consentResponse.json()) as { redirect: boolean; url: string }
      if (!consentJson.redirect || !consentJson.url) {
        throw new Error(
          `oauthClient.getAuthorizationCodeWithPkce: consent response missing redirect url. Got: ${JSON.stringify(consentJson)}`
        )
      }

      const codeUrl = new URL(consentJson.url)
      const code = codeUrl.searchParams.get('code')
      if (code === null || code === '') {
        const errorParam = codeUrl.searchParams.get('error')
        const errorDescription = codeUrl.searchParams.get('error_description') ?? ''
        throw new Error(
          `oauthClient.getAuthorizationCodeWithPkce: consent redirect URL has no code parameter. error=${errorParam ?? 'none'} description=${errorDescription}`
        )
      }
      const state = codeUrl.searchParams.get('state') ?? undefined
      return { code, ...(state !== undefined && { state }) }
    }

    const url = new URL(location, input.redirectUri)
    const code = url.searchParams.get('code')
    if (code === null || code === '') {
      const errorParam = url.searchParams.get('error')
      const errorDescription = url.searchParams.get('error_description') ?? ''
      throw new Error(
        `oauthClient.getAuthorizationCodeWithPkce: redirect URL has no code parameter. error=${errorParam ?? 'none'} description=${errorDescription}`
      )
    }
    const state = url.searchParams.get('state') ?? undefined

    return { code, ...(state !== undefined && { state }) }
  }

  /**
   * Exchange an authorization code for an access token (OAuth 2.1).
   *
   * Sends `grant_type=authorization_code` to the token endpoint. The
   * `code_verifier` MUST match the `code_challenge` supplied during the
   * authorize step (PKCE-S256 binding).
   */
  async exchangeCode(input: ExchangeCodeInput): Promise<OAuthTokenResponse> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
      ...(input.clientSecret !== undefined && { client_secret: input.clientSecret }),
      ...(input.resource !== undefined && { resource: input.resource }),
    })
    const response = await this.request.post('/api/auth/oauth2/token', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: body.toString(),
    })

    if (response.status() !== 200) {
      const text = await response.text()
      throw new Error(
        `oauthClient.exchangeCode: expected 200 from /api/auth/oauth2/token, got ${response.status()}. Body: ${text}`
      )
    }

    return (await response.json()) as OAuthTokenResponse
  }

  /**
   * Revoke an access or refresh token (RFC 7009).
   *
   * Per spec, the AS MUST respond 200 even when the supplied token is
   * unknown — the helper still returns `{ ok: true }` in that case (callers
   * should rely on follow-up introspection to assert the token is no
   * longer active).
   */
  async revokeToken(input: RevokeTokenInput): Promise<{ ok: boolean }> {
    const body = new URLSearchParams({
      token: input.token,
      client_id: input.clientId,
      ...(input.clientSecret !== undefined && { client_secret: input.clientSecret }),
      ...(input.tokenTypeHint !== undefined && { token_type_hint: input.tokenTypeHint }),
    })
    const response = await this.request.post('/api/auth/oauth2/revoke', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: body.toString(),
    })
    return { ok: response.status() === 200 }
  }

  /**
   * Introspect a token (RFC 7662).
   *
   * Returns `{ active: false }` for unknown / expired / revoked tokens
   * (RFC 7662 §2.2). When the token is active, returns full claim set
   * including `sub` (user id), `scope`, `client_id`, `exp`, `iat`, `aud`.
   */
  async introspectToken(input: IntrospectTokenInput): Promise<OAuthIntrospectResponse> {
    const body = new URLSearchParams({
      token: input.token,
      client_id: input.clientId,
      ...(input.clientSecret !== undefined && { client_secret: input.clientSecret }),
    })
    const response = await this.request.post('/api/auth/oauth2/introspect', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: body.toString(),
    })

    if (response.status() !== 200) {
      const text = await response.text()
      throw new Error(
        `oauthClient.introspectToken: expected 200 from /api/auth/oauth2/introspect, got ${response.status()}. Body: ${text}`
      )
    }

    return (await response.json()) as OAuthIntrospectResponse
  }

  /**
   * Fetch the OIDC UserInfo claims for the authenticated user
   * (`GET /api/auth/oauth2/userinfo`, OIDC §5.3).
   *
   * Requires a valid access token whose grant included the `openid` scope.
   * The AS responds with at least `sub`; other claims (`name`, `email`,
   * `email_verified`) depend on requested scopes.
   */
  async fetchUserInfo(accessToken: string): Promise<OidcUserInfoResponse> {
    const response = await this.request.get('/api/auth/oauth2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (response.status() !== 200) {
      const text = await response.text()
      throw new Error(
        `oauthClient.fetchUserInfo: expected 200 from /api/auth/oauth2/userinfo, got ${response.status()}. Body: ${text}`
      )
    }

    return (await response.json()) as OidcUserInfoResponse
  }
}

/**
 * Build a deterministic PKCE-S256 challenge/verifier pair for use in spec
 * `getAuthorizationCodeWithPkce()` calls.
 *
 * The verifier is 43-128 chars of unreserved characters (RFC 7636 §4.1).
 * The challenge is `BASE64URL(SHA256(verifier))` (RFC 7636 §4.2).
 *
 * Spec usage:
 *
 * ```typescript
 * const pkce = await generatePkcePair()
 * const { code } = await oauthClient.getAuthorizationCodeWithPkce({
 *   ...
 *   codeChallenge: pkce.codeChallenge,
 *   codeChallengeMethod: 'S256',
 * })
 * const tokens = await oauthClient.exchangeCode({
 *   ...
 *   code,
 *   codeVerifier: pkce.codeVerifier,
 * })
 * ```
 */
export const generatePkcePair = async (): Promise<{
  readonly codeVerifier: string
  readonly codeChallenge: string
}> => {
  // Generate 32 random bytes → base64url-encode → 43 chars (no padding).
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const codeVerifier = base64UrlEncode(bytes)

  // SHA-256 the verifier and base64url-encode the digest.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))
  const codeChallenge = base64UrlEncode(new Uint8Array(digest))

  return { codeVerifier, codeChallenge }
}

const base64UrlEncode = (bytes: Uint8Array): string => {
  // Web Crypto returns ArrayBuffer; spec uses `Uint8Array` consistently.
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  const b64 = btoa(binary)
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
