/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Hono } from 'hono'
import { claimFor, claimsDomains } from '@/domain/models/app/auth/domains-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { resolveRequireEmailVerification } from '@/domain/models/app/auth/sign-up-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { chainAccessRequestRoutes } from './access-request-routes'
import { chainAccountListRoutes } from './account-lists-routes'
import { chainAdminInvitationRoutes } from './admin-invitation-routes'
import { chainAdminUserAttributesRoutes } from './admin-user-attributes-routes'
import { applyAuthAddressBudgetMiddleware } from './auth-address-budgets'
import {
  setupAgentUserListFilter,
  setupSavedLanguageCookie,
  setupSessionRoleLabel,
  setupOauthProtectedResourceRoute,
  setupOauthWellKnownRoutes,
} from './auth-intercept-routes'
import {
  applyAdminRoleCheckMiddleware,
  applyAuthCheckMiddleware,
  applyAuthRateLimitMiddleware,
  applyRateLimitMiddleware,
} from './auth-middleware'
import { chainDeviceApprovalRoutes, type DeviceApprovalRouteDeps } from './device-approval-routes'
import { readErrorCode, rewritesForbiddenToNotFound } from './forbidden-to-not-found'
import { chainInviteLinkRoutes } from './invite-link-routes'
import { applyMetadataClientBudgetMiddleware } from './metadata-client-budgets'
import { setupOauthConsentDoors } from './oauth-consent-doors'
import { authorizeAnswer, setupOauthFailureDoors } from './oauth-failure-doors'
import { introspectionHeldToConnection } from './oauth-introspect-standing'
import { setupOauthUserinfoStanding } from './oauth-userinfo-standing'
import {
  chainOrganizationInvitationRoutes,
  type OrganizationInvitationRouteDeps,
} from './organization-invitation-routes'
import { chainOrganizationTeamRoutes } from './organization-team-routes'
import { applyReplacedSessionGuard } from './replaced-session-guard'
import type { AiChangeJudge } from './connected-app-rows'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { App } from '@/domain/models/app'
// Both type-only. The OAuth metadata handlers and the auth instance are the
// two things this module needed the Better Auth package for; they now arrive as
// parameters (`authInstance`, `runtime`) from `createHonoApp`, which loads the
// package once, at boot, only when `app.auth` is set.
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { createEmailHandlers } from '@/infrastructure/auth/better-auth/email-handlers'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'

/**
 * Which sign-ups mail the address they name, and so draw on its send budget:
 * every one where the app verifies addresses (a new address gets its
 * verification link, a registered one the notice that someone tried), else a
 * claimed domain's (a link to choose a password). `undefined`: none.
 */
const signUpDrawsOnSendBudget = (auth: App['auth']): ((address: string) => boolean) | undefined => {
  if (resolveRequireEmailVerification(auth)) return () => true
  return claimsDomains(auth) ? (address) => claimFor(auth, address) !== undefined : undefined
}

/**
 * RFC 7662 token introspection, held to the token's connection.
 *
 * Every request goes to the sign-in library, which authenticates the
 * introspecting client before it reads the token: one carrying no client
 * secret, no `Basic` header and no client assertion is refused `401
 * invalid_client`, whatever its stored row says and whether or not the token
 * is valid, with the same answer for a client id nobody registered. A client
 * id is public (a metadata-document client's id is an address anyone can
 * read), so it authorises nothing on its own. A public client learns that its
 * token is no longer valid from the resource's own `401`.
 *
 * An active answer is then held to the token's connection
 * (`oauth-introspect-standing.ts`), which the library does not see.
 *
 * Mounted BEFORE the Better Auth catch-all so Hono's first-match routing
 * picks it up before the `POST /api/auth/*` wildcard.
 */
const setupOauthIntrospectHeldToConnection = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>
): Readonly<Hono> =>
  honoApp.post('/api/auth/oauth2/introspect', async (c) => {
    // Clone before reading the body, so the original stream goes to the library.
    const forwarded = c.req.raw.clone()
    const { token } = await c.req.parseBody()
    return introspectionHeldToConnection(
      c,
      typeof token === 'string' ? token : undefined,
      await authInstance.handler(forwarded)
    )
  })

/**
 * Setup Better Auth routes with dynamic configuration
 *
 * Mounts Better Auth handler at /api/auth/* which provides all authentication endpoints.
 *
 * Creates a Better Auth instance dynamically based on the app's auth configuration,
 * allowing features like requireEmailVerification to be controlled per app.
 *
 * IMPORTANT: Better Auth instance is created once per app configuration and reused
 * across all requests to maintain internal state consistency.
 *
 * If no auth configuration is provided, no auth routes are registered and all
 * /api/auth/* requests will return 404 Not Found.
 *
 * Better Auth natively provides:
 * - Authentication: sign-up, sign-in, sign-out, verify-email, send-verification-email
 * - Admin Plugin: list-users, get-user, set-role, ban-user, unban-user, impersonate-user, stop-impersonating
 * - Organization Plugin: create-organization, list-organizations, get-organization, set-active-organization
 * - Two-Factor: enable, disable, verify
 * - Magic Link: send, verify
 *
 * Native Better Auth handles:
 * - Banned user rejection (automatic in admin plugin)
 * - Single-use verification tokens (automatic)
 * - Admin role validation (via adminRoles/adminUserIds config)
 * - Organization membership validation (automatic)
 *
 * @param honoApp - Hono application instance
 * @param app - Application configuration with auth settings
 * @param deps - What the composition root builds and threads in; see {@link AuthRouteDeps}
 * @returns Hono app with auth routes configured (or unchanged if auth is disabled)
 */
/**
 * Everything `setupAuthRoutes` needs that only the composition root can build.
 *
 * A bag rather than positional parameters: each is a CONSTRUCTED object handed
 * down from `compose-hono-app.ts`, none is derived from the request, and the set
 * grows whenever another engine dependency stops being imported here — building
 * one here would put its transport in the import graph of a request handler.
 *
 * The instance-bound ones are `undefined` together, exactly when `app.auth` is unset:
 * `createHonoApp` builds them as a set, so one guard below covers all of them.
 */
export interface AuthRouteDeps {
  readonly authInstance: Readonly<ReturnType<typeof createAuthInstance>> | undefined
  readonly runtime: AuthRuntime | undefined
  /**
   * Handlers for password-reset / verification / magic-link mail, built at the
   * composition root. Non-optional: an app with auth but no SMTP still gets
   * handlers — they log the intended message instead of contacting a transport.
   */
  readonly emailHandlers: Readonly<ReturnType<typeof createEmailHandlers>>
  readonly invitations: InvitationServices | undefined // the invitation store + engine
  /** Builds the calls behind the invitations to a customer organisation. */
  readonly organizationInvitationEngineOver: OrganizationInvitationRouteDeps['engineOver']
  /** Builds the calls behind the page approving a sign-in of the command line. */
  readonly deviceRequestEngineOver: DeviceApprovalRouteDeps['engineOver']
  /** The runtime's security-event stream: an approved access request, and a profile request whose token a network rule ignored, are published to it. */
  readonly publishSecurityEvent?: (event: {
    readonly name: string
    readonly outcome: 'success' | 'failure'
    readonly userId?: string
    readonly email?: string | null | undefined
    readonly role?: string | null | undefined
    readonly clientAddress?: string
    readonly userAgent?: string | undefined
    readonly surface?: string | undefined
  }) => void
  /** Whether the AI tools let an account change nothing, built from them (`api/mcp/change-reach.ts`). */
  readonly aiChangeJudge?: AiChangeJudge | undefined
}

/**
 * Close every route of the organisation plugin, the engine's own team adapters
 * under the same prefix included, in an app serving customer organisations:
 * each answers 404 to everyone, before a session is read. The library's own
 * refusals tell an organisation that does not exist from one the caller is not
 * in; the engine's routes (`organization-routes.ts`) do not, and groups are set
 * through `PUT /api/admin/users/:userId/groups`.
 */
const closeOrganizationPluginRoutes = (honoApp: Readonly<Hono>, app: App): Readonly<Hono> =>
  servesOrganizations(app)
    ? honoApp.all('/api/auth/organization/*', (c) => notFound(c, 'Not Found'))
    : honoApp

export function setupAuthRoutes(
  honoApp: Readonly<Hono>,
  app: App | undefined,
  deps: AuthRouteDeps
): Readonly<Hono> {
  const { authInstance, runtime, emailHandlers, invitations, publishSecurityEvent } = deps
  // No auth config: no auth route, so every /api/auth/* answers 404. The
  // instance-bound deps are non-null exactly when `app.auth` is set, so this
  // one guard covers them all and no route below has to re-check.
  if (!app?.auth || !authInstance || !runtime || !invitations) {
    return honoApp
  }

  // The instance is ALWAYS the one `createHonoApp` built, shared with page
  // routes for session extraction. No `?? createAuthInstance(app.auth, app)`
  // fallback: it would make this module need `createAuthInstance` as a VALUE,
  // which loads the entire Better Auth package at boot, and would build a
  // SECOND instance with different arguments (no `app`).

  // Apply authentication check middleware (admin features always enabled when auth is configured)
  // This ensures 401 is returned before any parameter validation, preventing information leakage
  // Ahead of every auth route: a late answer to a session the 2FA change
  // replaced must not clear the new session cookie (`replaced-session-guard`).
  const appWithAuthCheck = applyAuthCheckMiddleware(
    applyReplacedSessionGuard(closeOrganizationPluginRoutes(honoApp, app)),
    authInstance
  )

  // Apply admin-role check middleware. Per S1 anti-enumeration, non-admin
  // callers hitting `/api/auth/admin/*` receive 404 here (BEFORE Better Auth's
  // own 403). Runs after the auth-check so we already know the session exists.
  const appWithAdminRoleCheck = applyAdminRoleCheckMiddleware(appWithAuthCheck, authInstance, app)

  // Apply rate limiting middleware to admin routes
  const appWithAdminRateLimit = applyRateLimitMiddleware(appWithAdminRoleCheck)

  // Apply rate limiting middleware to authentication endpoints (sign-in, sign-up,
  // password reset, and every route that sends mail)
  // Then the budgets kept per email address: one send budget across every
  // route that mails a code or link, and the lock on code guesses.
  // Then the budget for OAuth clients named by a metadata document nobody
  // connected, ahead of every route that resolves a client (and fetches it).
  const appWithAuthRateLimit = applyMetadataClientBudgetMiddleware(
    applyAuthAddressBudgetMiddleware(
      applyAuthRateLimitMiddleware(appWithAdminRateLimit),
      signUpDrawsOnSendBudget(app?.auth)
    )
  )

  // Register Sovrium-engine admin invitation routes BEFORE the Better Auth
  // catch-all so the specific paths win the route lookup. These are NOT
  // Better Auth plugin endpoints — they live in the Sovrium engine because
  // Better Auth has no first-class concept of admin-driven invitation that
  // matches Sovrium's "1 app = 1 organization, decoupled user_access" model.
  // The invitations to a customer organisation are apart from them, and
  // chained in an app declaring `auth.organizations` only.
  const appWithInvitationRoutes = chainOrganizationInvitationRoutes(
    chainInviteLinkRoutes(
      chainAccessRequestRoutes(
        chainAdminInvitationRoutes(
          chainAdminUserAttributesRoutes(appWithAuthRateLimit, authInstance, app),
          authInstance,
          { emailHandlers, invitations },
          app
        ),
        { authInstance, app, emailHandlers, invitations, publishSecurityEvent }
      ),
      { authInstance, app, emailHandlers, invitations }
    ),
    {
      authInstance,
      app,
      invitations,
      send: emailHandlers.organizationInvitation,
      engineOver: deps.organizationInvitationEngineOver,
    }
  )
  // The page approving a sign-in, in an app declaring `auth.deviceAuthorization` only.
  const appWithDevicePage = chainDeviceApprovalRoutes(appWithInvitationRoutes, {
    authInstance,
    app,
    engineOver: deps.deviceRequestEngineOver,
  })

  // Expose the plugin's RFC 9728 resource-server metadata document at the root
  // path, after the per-reader account lists; it pairs with the authorization-server
  // metadata for the OAuth discovery MCP clients expect, before the catch-all.
  const appWithProtectedResource = setupOauthProtectedResourceRoute(
    chainAccountListRoutes(appWithDevicePage, { authInstance, invitations, app }),
    authInstance,
    app,
    runtime
  )

  // The consent doors and the failure doors (`oauth-consent-doors.ts`,
  // `oauth-failure-doors.ts`) go before the `/api/auth/*` catch-all. The authorize
  // route answers OAuth 2.1's S256-only rule as `invalid_request` (RFC 6749
  // §4.1.2.1), and a refusal a person meets with the failure page (`authorizeAnswer`).
  const appWithOauthPkceValidation = setupOauthFailureDoors(
    setupOauthConsentDoors(appWithProtectedResource, authInstance, {
      app,
      judge: deps.aiChangeJudge,
    }),
    authInstance,
    app,
    runtime.isSignedAuthorizeRequest
  ).get('/api/auth/oauth2/authorize', async (c) => {
    const codeChallengeMethod = c.req.query('code_challenge_method')
    if (codeChallengeMethod !== undefined && codeChallengeMethod !== 'S256') {
      return c.json(
        {
          error: 'invalid_request',
          error_description: 'Only S256 code_challenge_method is supported per OAuth 2.1',
        },
        400
      )
    }
    return authorizeAnswer(c, app, await authInstance.handler(c.req.raw))
  })

  // Intercept the admin list-users endpoint to exclude AI agent users by
  // default. Registered before the Better Auth catch-all so the specific GET
  // route wins; the handler delegates listing to Better Auth then filters.
  const appWithAgentUserFilter = setupSavedLanguageCookie(
    setupSessionRoleLabel(
      setupAgentUserListFilter(
        setupOauthUserinfoStanding(
          appWithOauthPkceValidation,
          authInstance,
          app,
          publishSecurityEvent
        ),
        authInstance,
        app
      ),
      authInstance,
      app
    ),
    app
  )

  // Mount OAuth 2.1 / OIDC well-known discovery documents at root domain level.
  // Better Auth mounts under /api/auth so the plugin's internal well-known routes
  // resolve to /api/auth/.well-known/* — not the RFC-required root path. These
  // handlers delegate to the auth instance's getOAuthServerConfig / getOpenIdConfig
  // API methods to produce the correct document at the root path.
  const appWithWellKnown = setupOauthWellKnownRoutes(
    appWithAgentUserFilter,
    authInstance,
    app,
    runtime
  )

  // RFC 7662 introspection, for an authenticated client only, held to the token's connection.
  const appWithIntrospect = setupOauthIntrospectHeldToConnection(appWithWellKnown, authInstance)

  // Mount Sovrium's organization-team adapters (envelope normalization +
  // get-team / delete-team) BEFORE the Better Auth catch-all so the specific
  // routes win Hono's first-match lookup.
  const appWithTeamRoutes = chainOrganizationTeamRoutes(appWithIntrospect, authInstance, app)

  // Mount Better Auth handler for all /api/auth/* routes
  // Better Auth natively handles:
  // - Authentication flows (sign-up, sign-in, sign-out, email verification)
  // - Admin operations (list-users, get-user, set-role, ban-user, impersonation)
  // - Organization management (create, list, get, set-active, invite members)
  // - Two-factor authentication (enable, disable, verify)
  // - Magic link authentication (send, verify)
  // - Banned user rejection (automatic for admin plugin)
  // - Single-use verification tokens (automatic)
  // - Team operations (create-team, add-team-member, etc.) when teams plugin enabled
  //
  // IMPORTANT: Better Auth handles its own routing and expects the FULL request path
  // including the /api/auth prefix. We pass the original request without modification.
  //
  // S1 anti-enumeration: a Better Auth 403 that refuses the CALLER's
  // permission is rewritten to the canonical 404 envelope, so the permission
  // boundary is not discoverable — see `rewritesForbiddenToNotFound` for which
  // 403s qualify and which are kept.
  return appWithTeamRoutes.on(['POST', 'GET'], '/api/auth/*', async (c) => {
    const response = await authInstance.handler(c.req.raw)
    if (
      response.status === 403 &&
      rewritesForbiddenToNotFound(c.req.path, response.status, await readErrorCode(response))
    ) {
      return notFound(c, 'Not Found')
    }
    return response
  })
}
