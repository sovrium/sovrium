/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cimd } from '@better-auth/cimd'
import { mcp } from '@better-auth/mcp'
import { jwt } from 'better-auth/plugins'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import {
  ACCEPTED_OAUTH_SCOPES,
  ADVERTISED_OAUTH_SCOPES,
} from '@/domain/models/app/auth/mcp-oauth-scope-service'
import {
  administratorHeldForPasskey,
  adminPlaneAdmits,
} from '@/domain/models/app/auth/passkeys-service'
import { isAdminTier } from '@/domain/models/app/auth/roles'
import { roleSegments } from '@/domain/models/app/auth/roles/role-write-validation'
import { parseOAuthServerBaseUrl } from '@/domain/models/process-env/mcp'
import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { isAnonymousClientRegistrationEnabled } from '@/domain/models/process-env/oauth'
import { resolveRateLimitWindowSeconds } from '@/domain/models/process-env/rate-limit-window'
import { mcpProtectedResource, mcpResourceIdentifier } from '../mcp-resource-identity'
import { fetchClientMetadataResource } from './client-metadata-fetch'
import { buildOauthAnonymousRegistrationPlugin } from './oauth-anonymous-registration'
import { buildOauthClientMetadataBoundsPlugin } from './oauth-client-metadata-bounds'
import { buildOauthConsoleScopePlugin } from './oauth-console-scope'
import { buildOauthGrantStandingPlugin } from './oauth-grant-standing'
import { buildOauthLoopbackSignInClientPlugin } from './oauth-loopback-sign-in-client'
import { buildOauthOrganizationPlugin, connectionOrganizationOptions } from './oauth-organization'
import { buildOauthUnservedMcpResourcePlugin } from './oauth-unserved-mcp-resource'
import type { ProgramApprovalPolicies } from './device-approval'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'

/**
 * Build the Better Auth `oauth-provider` plugin (canonical OAuth 2.1 / OIDC 1.0
 * authorization server).
 *
 * The plugin exposes the standard set of endpoints under `/api/auth/oauth2/*`:
 *
 * - `GET /.well-known/oauth-authorization-server` — RFC 8414 metadata
 * - `GET /.well-known/openid-configuration`        — OIDC Discovery 1.0
 * - `POST /api/auth/oauth2/register`               — RFC 7591 Dynamic Client Registration
 * - `GET  /api/auth/oauth2/authorize`              — OAuth 2.1 authorization (PKCE-S256 required)
 * - `POST /api/auth/oauth2/consent`                — User-consent acknowledgement
 * - `POST /api/auth/oauth2/continue`               — Resume after select-account / postLogin
 * - `POST /api/auth/oauth2/token`                  — Token endpoint (authorization_code + refresh_token)
 * - `GET  /api/auth/oauth2/userinfo`               — OIDC UserInfo (claims for the access token)
 * - `POST /api/auth/oauth2/introspect`             — RFC 7662 introspection
 * - `POST /api/auth/oauth2/revoke`                 — RFC 7009 revocation
 * - `POST /api/auth/oauth2/get-client`             — Plugin-specific client lookup helper
 *
 * Sovrium-tuned defaults:
 *
 * - `allowDynamicClientRegistration: true` — the RFC 7591 endpoint is served,
 *   but only an administrator registers a client unless the operator opens it
 *   (see `clientPrivileges` below).
 * - `accessTokenExpiresIn: 3600` (1h)      — industry standard.
 * - `refreshTokenExpiresIn: 30 * 24 * 3600` (30d) — industry standard.
 * - `loginPage`                            — the app's `auth.loginPage` (default `/login`).
 * - `consentPage: '/oauth/consent'`        — Sovrium engine page.
 *
 * The plugin is only mounted when `app.auth` is configured. Without auth, all
 * `/api/auth/*` routes return 404 and there is no identity to authorize.
 *
 * Note: Sovrium does NOT expose plugin options in the app schema yet. All
 * tunables stay env-var driven (operator concern, per the env-configured MCP server design split rule):
 * token lifetimes via Sovrium env vars when implementation lands; the schema
 * may grow `app.auth.oauthServer.{...}` fields in a future pass once the
 * route wiring is complete and we know which knobs schema authors actually
 * need vs which stay operator-only.
 */
/** The client actions that change nothing. */
const READS_OF_A_CLIENT: ReadonlySet<string> = new Set(['read', 'list'])

/**
 * The `clientPrivileges` decision. Upstream reads `undefined` or `false` as a
 * refusal, so every action is answered explicitly:
 *
 * - `create`: an admin-tier account, on a session a passkey opened where the
 *   app requires one of its administrators, or anyone when the operator set
 *   `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`.
 * - `configure-client-credentials-scopes`: refused, as upstream refuses it
 *   when no hook is configured.
 * - reading a client or the caller's own list: allowed, as with no hook;
 *   upstream still checks that the caller owns the client.
 * - every other action (changing a client, its secret, deleting it): the same,
 *   except that an administrator does it on a session a passkey opened where
 *   the app requires one of her. Open registration opens `create` alone.
 */
export const mayActOnClient = (
  authConfig: Auth,
  action: string,
  caller: { readonly role: unknown; readonly signInMethod: unknown }
): boolean => {
  if (action === 'configure-client-credentials-scopes') return false
  if (READS_OF_A_CLIENT.has(action)) return true
  const app = { auth: authConfig }
  const { role } = caller
  const signInMethod = typeof caller.signInMethod === 'string' ? caller.signInMethod : undefined
  if (action !== 'create') return !administratorHeldForPasskey({ role, signInMethod }, app)
  if (isAnonymousClientRegistrationEnabled(process.env)) return true
  return adminPlaneAdmits(
    roleSegments(role).some((segment) => isAdminTier(segment, app)),
    app,
    signInMethod
  )
}

/**
 * Client ID Metadata Documents, composed after `mcp()` only while the AI tools
 * are served over HTTP (MCP on, over `streamable-http`): the question the MCP
 * mount asks. On the stdio transport no client reaches the tools over HTTP, so
 * it is answered as MCP off.
 *
 * A client such as Claude names an `https` URL as its `client_id`; the server
 * fetches the JSON document at that URL and treats it as the client's
 * registration, so nothing is registered beforehand. One client row is kept
 * per document URL and reused by every person who connects it. Otherwise
 * nothing is composed: the metadata advertises neither
 * `client_id_metadata_document_supported` nor the `none` auth method, and a
 * URL client id is an unknown client.
 *
 * The fetch is anonymous-triggered, so it goes through the strictest outbound
 * transport (`client-metadata-fetch.ts`). The MCP metadata profile
 * requires `client_name` and `redirect_uris`, and accepts a document listing
 * a grant the server does not offer (Claude's lists `jwt-bearer`).
 * When a stored client's document cannot be fetched again for a transient
 * reason (no connection, a timeout, a `5xx`), the stored client stands in for
 * up to 24 hours after its document was last read, the library's maximum.
 */
const clientMetadataDocumentPlugins = (toolsServed: boolean) =>
  toolsServed
    ? [
        cimd({
          metadataProfile: 'mcp-2026-07-28',
          fetchClientMetadataResource,
          metadataStaleIfError: '24h',
        }),
      ]
    : []

/** The engine's consent screen (`oauth-consent-routes.ts`). */
const CONSENT_PAGE = '/oauth/consent'

export const buildOauthServerPlugin = (
  authConfig?: Auth,
  hookContext?: {
    readonly policies: Pick<AuthHookPolicies, 'recordOAuthRefreshRefused'> & ProgramApprovalPolicies
  }
) => {
  if (!authConfig) return []
  // Refuse a plain-http public origin in Sovrium's own words, naming BASE_URL,
  // before `mcp()` refuses it in words that never do. `mcp()` is built for
  // every app with sign-in, so this runs with MCP off too.
  parseOAuthServerBaseUrl(process.env)
  const toolsServed = mcpHttpToolsMountedIn(process.env)

  return [
    // The JWT plugin is a peer dependency of oauth-provider when
    // `disableJwtPlugin` is false (the default + recommended path). It signs
    // OIDC `id_token`s and OAuth access tokens with rotating EdDSA keys
    // exposed through the `/.well-known/jwks.json` endpoint. Without this
    // plugin oauth-provider throws `BetterAuthError("jwt_config")` at first
    // use (see `node_modules/@better-auth/oauth-provider/dist/utils-*.mjs`).
    //
    // `disableSettingJwtHeader`: by default the plugin signs a JWT of the user
    // after EVERY session lookup (`/get-session`, which the engine's own
    // `api.getSession` takes too) and sets it as a `set-auth-jwt` header that
    // nothing here reads. That cost a key read and a signature per lookup, and
    // on a fresh database it minted the signing key INSIDE the first signed-in
    // reads, one insert per concurrent request: a write that kept those reads
    // from ever being stopped (a write started is never cancelled). Keys are
    // now minted only where a token is issued or the JWKS is published.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      // ────────────────────────────────────────────────────────────────────
      // MCP protected resource (RFC 8707 / RFC 9728)
      //
      // `mcp()` IS the OAuth provider — it cannot be composed with a separate
      // `oauthProvider()`. Naming a resource lets a client ask for a token
      // audience-bound to THIS MCP server, which is what the endpoint checks
      // before it accepts a bearer.
      //
      // A consequence worth stating plainly: an audience-bound token is issued
      // as a signed JWT rather than as an opaque database row, and a JWT cannot
      // be revoked per-token — `/oauth2/revoke` answers `unsupported_token_type`
      // for one. It reaches only clients that ASK for the resource; a client
      // that never sends a `resource` parameter still receives an opaque,
      // revocable token, so existing OAuth clients are unaffected.
      //
      // What replaces per-token revocation is session liveness: introspection
      // re-reads the token's `sid` against the live session row, so signing out
      // withdraws the token immediately. Specs -017 and -018 pin both halves.
      //
      // `accessTokenTtl` is deliberately short. A user's token has a `sid` to
      // check; a `client_credentials` token has none, and expiry is the only
      // control left over it.
      //
      // While the AI tools are not served over HTTP, a request for this
      // resource is refused (`buildOauthUnservedMcpResourcePlugin` below).
      // ────────────────────────────────────────────────────────────────────
      resource: mcpResourceIdentifier(),
      resources: [mcpProtectedResource()],
      // `console` is accepted from any client but advertised nowhere: the
      // protected-resource document lists the advertised scopes, so a client
      // asks for it only when an administrator tells it to. It changes which
      // MCP tools are listed, never what the account may do.
      //
      // A client is stored with the identity scopes alone, so a request that
      // names no scope is granted those, never `console`; the console-scope
      // plugin below lets any client name it when it authorises.
      scopes: [...ACCEPTED_OAUTH_SCOPES],
      clientRegistrationDefaultScopes: [...ADVERTISED_OAUTH_SCOPES],
      advertisedMetadata: { scopes_supported: [...ADVERTISED_OAUTH_SCOPES] },
      // ──────────────────────────────────────────────────────────────────────
      // Dynamic Client Registration (RFC 7591)
      //
      // MCP clients self-register before driving an authorization-code flow.
      // Three settings decide who may register:
      //
      // - `allowDynamicClientRegistration: true` serves the RFC 7591 endpoint.
      // - `clientPrivileges` (below) decides, for a caller WITH a session,
      //   whether it may create a client: only an administrator (an admin-tier
      //   role, the same predicate the operator plane uses, on a session a
      //   passkey opened where the app requires one of them), unless the
      //   operator opened registration with the environment variable below,
      //   which then admits every caller. A refused member gets upstream's 401
      //   and nothing is written to `auth.oauth_client`. A client's name is what
      //   the consent screen shows the user, so letting any member write one is
      //   a phishing primitive inside the app's own domain. Changing or deleting
      //   a client is its owner's, an administrator's on the same session.
      // - `allowUnauthenticatedClientRegistration` decides the caller WITHOUT a
      //   session.
      //
      // `allowUnauthenticatedClientRegistration` is the second check, and it is
      // now OFF by default. It was hardcoded `true`, which made
      // /register an unauthenticated WRITE: any caller could mint a `client_id`
      // carrying an attacker-chosen `client_name` and `redirect_uris`, and the
      // name is what the consent screen shows the user — a phishing primitive on
      // top of an unbounded insert into `auth.oauth_client`. Better Auth's own
      // default is `false`, and upstream's answer for the very MCP case this was
      // enabled for is the `@better-auth/cimd` plugin (domain-verified Client ID
      // Metadata Documents), not open registration.
      //
      // With it off the endpoint answers 401 + `WWW-Authenticate: Bearer`, NOT
      // 404: `registration_endpoint` is advertised in the RFC 8414 metadata
      // document, so its existence is public by design and there is nothing to
      // enumerate. The 404 anti-enumeration rule governs OBJECT access, not the
      // presence of a spec-mandated endpoint.
      //
      // Operators running Sovrium as a public MCP server re-open it with
      // `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true` — Claude Desktop,
      // Cursor and ChatGPT Dev Mode all register before any browser session
      // exists. Env var and not schema: operator posture, not app-author intent
      // (the env-configured MCP server design split).
      //
      // Specs: an auth OAuth server spec (refused by default), -021 (the env var
      // re-opens it).
      // ──────────────────────────────────────────────────────────────────────
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: isAnonymousClientRegistrationEnabled(process.env),
      clientPrivileges: ({ action, user, session }) =>
        mayActOnClient(authConfig, action, {
          role: user?.['role'],
          signInMethod: session?.['signInMethod'],
        }),

      // ──────────────────────────────────────────────────────────────────────
      // Token lifetimes (industry-standard defaults)
      //
      // These are operator concerns; surfacing them in schema would be noise
      // for app authors. If/when an operator needs to tune them, they will
      // be elevated to env vars (the env-configured MCP server design env-var-vs-schema split).
      // ──────────────────────────────────────────────────────────────────────
      accessTokenExpiresIn: 3600, // 1 hour
      refreshTokenExpiresIn: 30 * 24 * 3600, // 30 days

      // ──────────────────────────────────────────────────────────────────────
      // Engine page paths (required by the plugin)
      //
      // - `loginPage` is where the plugin redirects unauthenticated users
      //   when an OAuth flow needs them logged in (`prompt=login` or no
      //   active session), carrying the signed authorize query. It is the
      //   app's own sign-in page, `auth.loginPage` (default `/login`) — an
      //   app-relative path the schema guarantees, re-checked by
      //   `loginPageOf`, so it can never point the browser at another host.
      // - `consentPage` is where the plugin redirects to capture user
      //   consent for non-trusted clients. The page calls
      //   `POST /api/auth/oauth2/consent` to complete the flow. It is a
      //   Sovrium engine page; schema authors don't change it.
      // ──────────────────────────────────────────────────────────────────────
      loginPage: loginPageOf(authConfig),
      consentPage: CONSENT_PAGE,
      // In an app serving organisations, a connection works in the one consented to.
      ...connectionOrganizationOptions(authConfig, hookContext?.policies, CONSENT_PAGE),

      // No `silenceWarnings` here: the plugin has no such option and emits no
      // startup warning to silence. A warning that the metadata path is
      // non-standard would be a false positive anyway: Better Auth mounts under
      // `/api/auth` rather than the root, so the authorization-server metadata
      // document lives at `/api/auth/.well-known/oauth-authorization-server`,
      // and `setupOauthProtectedResourceRoute` and the plugin's
      // own metadata endpoint serve the document at the correct path, which
      // the OAuth specs assert.
    }),
    ...clientMetadataDocumentPlugins(toolsServed),
    // Not served: a client asking for a token for the MCP resource is sent
    // back `invalid_target`, never to the consent screen.
    ...(toolsServed ? [] : [buildOauthUnservedMcpResourcePlugin(mcpResourceIdentifier())]),
    // `console` is granted only when an authorisation request names it.
    buildOauthConsoleScopePlugin(),
    // A sign-in client registered on a loopback http address returns to that exact address.
    buildOauthLoopbackSignInClientPlugin(),
    // What a client says about itself is bounded wherever it registers.
    buildOauthClientMetadataBoundsPlugin(),
    // Open registration: one budget for the whole server, and a mark the sweep deletes by.
    ...(isAnonymousClientRegistrationEnabled(process.env)
      ? [
          buildOauthAnonymousRegistrationPlugin(
            () => resolveRateLimitWindowSeconds(process.env) * 1000
          ),
        ]
      : []),
    // The token endpoint refuses a code or refresh token whose connection has ended.
    buildOauthGrantStandingPlugin(hookContext?.policies.recordOAuthRefreshRefused, authConfig),
    // The organisation a consent names is judged before the provider writes it.
    ...(authConfig.organizations === undefined
      ? []
      : [buildOauthOrganizationPlugin(hookContext?.policies)]),
  ]
}
