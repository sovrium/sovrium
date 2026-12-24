/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every middleware an `/api/*` request passes before it reaches a handler,
 * in the ONE order that is the contract: transport guards, then the
 * per-address ceiling, then the per-route rate limits, then session
 * extraction, then the per-path authorisation gates.
 *
 * Kept beside `admin-route-guards.ts` and applied as a single call from the
 * chain, so that adding a route can never silently land upstream of a gate.
 */

import { analyticsIsEnabled } from '@/domain/models/app/analytics/analytics-enabled'
import { declaresFunctionEndpoint } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import {
  chainAdminRouteGuards,
  chainAdminRouteGuardsWithoutAuth,
  type SessionHono,
} from '@/presentation/api/middleware/admin-route-guards'
import { applyApiIpCeiling } from '@/presentation/api/middleware/api-ip-ceiling'
import {
  authMiddleware,
  requireAdmin,
  requireAuth,
  requireAuthOrGuestComment,
} from '@/presentation/api/middleware/auth'
import { chainMcpClientRouteGuards } from '@/presentation/api/middleware/mcp-client-guards'
import { applyWriteContract } from '@/presentation/api/middleware/mutation-id'
import { admitUnlockedVisitor } from '@/presentation/api/middleware/read-password-unlocks'
import {
  applyActivityRateLimitMiddleware,
  applyRequestGuards,
  applyTablesRateLimitMiddleware,
} from '@/presentation/api/middleware/request-guards'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Hono, MiddlewareHandler } from 'hono'

/** The admin-only analytics reports: session (when auth exists), sign-in, then admin tier. */
const ANALYTICS_ADMIN_REPORT_PATHS = [
  '/api/analytics/overview',
  '/api/analytics/pages',
  '/api/analytics/referrers',
  '/api/analytics/devices',
  '/api/analytics/campaigns',
  '/api/analytics/events',
] as const

/**
 * Gates for the analytics reports, applied only when the app has analytics.
 *
 * `/api/analytics/targets` takes the session but NOT `requireAuth` /
 * `requireAdmin`: its handler answers 404 for a missing session and for a
 * non-admin, which is the S1 anti-enumeration contract. A `requireAuth` there
 * would short-circuit with 401 first and confirm the endpoint exists to a
 * prober.
 */
const chainAnalyticsReportGuards = (
  hono: SessionHono,
  app: App,
  auth?: Readonly<ReturnType<typeof createAuthInstance>>
): SessionHono => {
  const gated = ANALYTICS_ADMIN_REPORT_PATHS.reduce<SessionHono>(
    (acc, path) =>
      (auth ? acc.use(path, authMiddleware(auth)) : acc)
        .use(path, requireAuth())
        .use(path, requireAdmin(app)),
    hono
  )
  return auth ? gated.use('/api/analytics/targets', authMiddleware(auth)) : gated
}

/**
 * A visitor's turn with an agent embedded on another website
 * (`POST /api/agents/<name>/embed/chat`, `agents/embed-routes.ts`) reads no
 * session: whoever sends it is nobody, whatever cookie the browser holds.
 */
const EMBED_TURN_PATH = /^\/api\/agents\/[^/]+\/embed\/chat$/

/** `handler`, skipped on an embedded agent's turn. */
const unlessEmbedTurn =
  (handler: MiddlewareHandler): MiddlewareHandler =>
  async (c, next) =>
    EMBED_TURN_PATH.test(c.req.path) ? next() : handler(c, next)

export const applyApiAuthGuards = (
  honoWithHealth: Hono,
  app: App,
  auth: Readonly<ReturnType<typeof createAuthInstance>> | undefined,
  env: ProcessEnvShape
) => {
  // Apply request timeout + body-size guards before rate limiting / auth so
  // oversized or slow requests are rejected as early as possible.
  // (Streaming routes are exempted from the timeout — see applyRequestGuards.)
  // The per-address ceiling, ahead of EVERY session lookup below — generous
  // enough that each per-route limit keeps refusing first. See api-ip-ceiling.ts.
  // The listed origins' CORS answer and the cross-site guard lead the server's
  // guard chain (`infrastructure/server/app-guard-chain.ts`), so a preflight is
  // answered before any guard or session lookup. See data-api-cors.ts.
  // The write contract leads every guard of a write route: a malformed
  // mutation id is refused before a body, a session or a table is read.
  const honoWithGuards = applyApiIpCeiling(
    applyRequestGuards(applyWriteContract(honoWithHealth, app), env),
    app,
    auth !== undefined
  )

  // Rate limits run BEFORE every authorisation gate, so a refused or
  // unauthenticated request is still counted. The records limiter counts a
  // signed-in caller by user and an anonymous one by IP, so the session is
  // EXTRACTED (never enforced) first on `/api/tables*`:
  // authMiddleware (extracts session) → tables rate limit → requireAuth (enforces auth)
  const honoWithTablesSession = auth
    ? honoWithGuards
        .use('/api/tables', authMiddleware(auth))
        .use('/api/tables/*', authMiddleware(auth))
        // A batch of reads is counted against the same caller's read budget.
        .use('/api/reads', authMiddleware(auth))
        // A read model reads as its caller, a visitor included: extracted, never required.
        .use('/api/read-models/*', authMiddleware(auth))
        // A database function's call: the same session, the same limit, then a sign-in required.
        .use('/api/database-functions/*', authMiddleware(auth))
    : honoWithGuards
  const honoWithTablesRateLimit = applyTablesRateLimitMiddleware(honoWithTablesSession)
  const honoWithActivityRateLimit = applyActivityRateLimitMiddleware(honoWithTablesRateLimit)

  // Apply auth middleware to protected routes
  // This extracts session from Better Auth and attaches to context
  // Activity endpoints ALWAYS require authentication (even when app.auth is not configured)
  // Table endpoints only require authentication if auth is configured
  // Analytics query endpoints require admin role; collect endpoint is public
  //
  // PG-02 guest-comment exemption: `/api/tables/*` uses `requireAuthOrGuestComment`
  // which permits unauthenticated `POST /api/tables/:tableId/records/:recordId/comments`
  // when the resolved table has `comments.guestComments: true`. Every other
  // `/api/tables/*` path still gets the normal 401-on-no-session contract.
  // The bare `/api/tables` list endpoint stays under `requireAuth()` — it
  // returns the table catalog which is never public.
  //
  // F6 dashboard-tier model: the admin-route tier guards read the App so a
  // custom top role (e.g. partner's `engineer`) resolves to `admin-editor`
  // implicitly.
  // A form with a custom `path` answers on a second, arbitrary URL that no
  // wildcard below covers (`/forms/*` and `/api/forms/*` miss e.g.
  // `/partner-order`). Without the session attached there, every caller
  // looks anonymous to that route's access gate — so the gate would deny
  // exactly the users it exists to admit, and `$user.*` prefills would
  // render empty.
  //
  // Each path is mounted individually rather than via `.use('/*')`, which
  // would run Better Auth's session lookup on every static asset. That is
  // safe to do because `FormPathSchema` forbids `*` and `:`, so every
  // declared path is a literal, exact-match route.
  const honoWithFormPathAuth = auth
    ? (app.forms ?? []).reduce<typeof honoWithActivityRateLimit>(
        (acc, form) =>
          typeof form.path === 'string'
            ? // The form's results page under its path reads the session too.
              (acc
                .use(form.path, authMiddleware(auth))
                .use(`${form.path}/results`, authMiddleware(auth))
                // A quiz respondent's own result page under the path, too.
                .use(
                  `${form.path}/result/*`,
                  authMiddleware(auth)
                ) as typeof honoWithActivityRateLimit)
            : acc,
        honoWithActivityRateLimit
      )
    : honoWithActivityRateLimit
  const honoWithPreAdminGuards = auth
    ? honoWithFormPathAuth
        // The session on `/api/tables*` is already extracted, ahead of the rate limit.
        .use('/api/tables', requireAuth())
        // A visitor who typed a table's password on a page reads it as a public one.
        .use('/api/tables/*', admitUnlockedVisitor(app))
        .use('/api/tables/*', requireAuthOrGuestComment(app))
        .use('/api/activity', authMiddleware(auth))
        .use('/api/activity', requireAuth())
        // The shares naming the caller (`permissions.share`): hers alone.
        .use('/api/shares', authMiddleware(auth))
        .use('/api/shares', requireAuth())
        .use('/api/activity/*', authMiddleware(auth))
        .use('/api/activity/*', requireAuth())
        .use('/api/database-functions/*', requireAuth())
    : honoWithActivityRateLimit
        .use('/api/activity', requireAuth())
        .use('/api/activity/*', requireAuth())
        // No sign-in exists, so no role calls a database function: every caller is a visitor.
        .use('/api/database-functions/*', requireAuth())

  // Every `/api/admin/*` guard lives in `admin-route-guards.ts` — BOTH mirrors
  // (auth-enabled and no-auth) side by side in one purpose-named file, so an
  // admin route can never be added to one and silently missed in the other.
  // That omission has shipped a hole before; see the module doc there.
  //
  // Applied at exactly this point in the chain, between the activity guards and
  // the analytics guards, so the registration order of every guard is unchanged
  // from when these two blocks were inlined here.
  // The MCP client status and tool catalogue are admin reads too (both mirrors).
  const honoWithAdminGuards = chainMcpClientRouteGuards(
    auth
      ? chainAdminRouteGuards(honoWithPreAdminGuards, auth, app)
      : chainAdminRouteGuardsWithoutAuth(honoWithPreAdminGuards, app),
    auth,
    app
  )

  // The analytics report gates exist only where the reports do. With no live
  // `analytics` block no `/api/analytics/*` route is registered, and a gate
  // left standing there would answer an anonymous probe 401 instead of the
  // 404 every other caller gets — confirming a surface the app never mounted.
  const honoWithAnalyticsGuards = analyticsIsEnabled(app)
    ? chainAnalyticsReportGuards(honoWithAdminGuards, app, auth)
    : honoWithAdminGuards

  // A function endpoint (`/fn/<path>`) reads its caller's session like a
  // webhook does; its handler answers an anonymous caller of a closed endpoint 404.
  const honoWithFunctionSession =
    auth !== undefined && declaresFunctionEndpoint(app)
      ? honoWithAnalyticsGuards.use('/fn/*', authMiddleware(auth))
      : honoWithAnalyticsGuards

  const honoWithAuth = auth
    ? honoWithFunctionSession
        // Automations: extract session so manual triggers can resolve
        // the caller's role against trigger.requiredRole. Webhook triggers
        // remain anonymous-friendly — handlers gate per-trigger inside the
        // application layer rather than rejecting at the middleware.
        .use('/api/automations/*', authMiddleware(auth))
        // The bare `/api/automations` listing endpoint is NOT covered by
        // the `/*` wildcard above (Hono requires at least one segment to
        // match `/*`). Require authentication so the listing cannot be used
        // as an anonymous enumeration oracle for configured webhook
        // automations — secrets are already redacted by `handleListAutomations`,
        // but the trigger names + request/query schemas are still attacker-
        // useful when discovered by an unauthenticated probe.
        .use('/api/automations', authMiddleware(auth))
        .use('/api/automations', requireAuth())
        // Buckets: extract session so the handler can decide per-bucket whether
        // auth is required (public: false → 401 if no session, public: true →
        // serve the file directly). Do NOT chain requireAuth() — that would
        // reject public-bucket requests before they reach the handler.
        .use('/api/buckets/*', authMiddleware(auth))
        // Connections (OAuth2 / API key / etc.): extract session so handlers
        // can authorize per (connection.scope, role). The OAuth2 callback is
        // accessed by an authenticated browser session (the user who started
        // the authorize flow), so authMiddleware is required here. We do
        // NOT chain requireAuth() — handlers return 401 directly so the
        // 'connection not found' (404) and 'unauthorized' (401) responses
        // can be distinguished cleanly per spec.
        .use('/api/connections/*', authMiddleware(auth))
        // Forms: extract the session so the
        // form-route handlers can enforce the form's own `access.require`
        // gate (401 for `authenticated`, 404 for role denials) and capture
        // the submitter id on the ledger. Both the canonical render route
        // (`/forms/:name`) and the submission endpoint
        // (`/api/forms/:name/submissions`) need the session. We do NOT chain
        // requireAuth() — public forms must stay anonymous-friendly; the
        // per-form gate decides.
        .use('/forms/*', authMiddleware(auth))
        .use('/api/forms/*', authMiddleware(auth))
        // Signing requests: extract the session so the request status and the
        // evidence routes judge their reader. Never requireAuth(): the sign and
        // decline routes are a link-holder's, answered from her signing cookie.
        .use('/api/signatures/*', authMiddleware(auth))
        // Active-scope session API (P-6): cookie-backed per-tableSlug
        // active assignment. Every handler re-validates the session, but
        // we still apply authMiddleware here so the existing session-
        // attached context helpers (`getSessionContext`) work uniformly.
        // Do NOT chain requireAuth() — the handlers return 401 directly so
        // 401 ('not signed in') and 404 ('scopeTables disabled') can be
        // distinguished cleanly.
        .use('/api/session/active-scope/:tableSlug', authMiddleware(auth))
        // Generic AI chat endpoint (cross-cutting). Always authenticated
        // when `app.auth` is configured — per an AI chat cross spec the
        // unauthenticated request must short-circuit to HTTP 401 before
        // the handler runs. The route itself is registered below by
        // `chainAiChatRoutes`.
        .use('/api/ai/chat', authMiddleware(auth))
        .use('/api/ai/chat', requireAuth())
        // Streaming variant — same auth contract (POST /api/ai/chat/stream).
        // Registered as a sibling route by `chainAiChatRoutes`; per
        // An AI chat stream spec must accept JSON body + return 200 + SSE.
        .use('/api/ai/chat/stream', authMiddleware(auth))
        .use('/api/ai/chat/stream', requireAuth())
        // Stopping a streamed turn (POST /api/ai/chat/stop) — the caller's own.
        .use('/api/ai/chat/stop', authMiddleware(auth))
        .use('/api/ai/chat/stop', requireAuth())
        // Deciding a held call from the chat window: authMiddleware only, so
        // anyone but the person the turn answered gets the handler's 404 (S1).
        .use('/api/ai/chat/approvals/*', authMiddleware(auth))
        // Answering a question the agent asked in the chat window: the same
        // contract, anyone but the person the turn answered gets 404 (S1).
        .use('/api/ai/chat/elicitations/*', authMiddleware(auth))
        // A view summarised by an agent from a page (`POST /api/ai/summaries`):
        // the session is attached; the handler answers 401 itself without one.
        .use('/api/ai/summaries', authMiddleware(auth))
        // Records drafted by an agent from a page (`POST /api/ai/drafts`), the same contract.
        .use('/api/ai/drafts', authMiddleware(auth))
        // Chat dictation (`POST /api/ai/transcriptions`). authMiddleware only:
        // an anonymous caller gets 404 from the handler, not the 401 above,
        // so the endpoint does not reveal that it exists (S1).
        .use('/api/ai/transcriptions', authMiddleware(auth))
        // Chat attachments: authMiddleware only, for the same reason — an
        // anonymous upload or read answers 404 from the handler (S1).
        .use('/api/ai/chat/attachments', authMiddleware(auth))
        .use('/api/ai/chat/attachments/*', authMiddleware(auth))
        // Conversation-history routes (durable AI chat memory,
        // The AI memory conversation history requirement) — list/get/delete a user's
        // conversation threads. Per-user scoping needs
        // the authenticated session, so both the bare path and the
        // `:sessionId` sub-paths get the auth chain.
        .use('/api/ai/conversations', authMiddleware(auth))
        .use('/api/ai/conversations', requireAuth())
        .use('/api/ai/conversations/*', authMiddleware(auth))
        .use('/api/ai/conversations/*', requireAuth())
        // Agent action + approval routes. authMiddleware extracts the session
        // so approval-decision handlers can RBAC-gate by role level. We do NOT
        // chain requireAuth() — the execute path runs without a session, and
        // the decision handlers return 401/403 directly so the spec can
        // distinguish unauthenticated from insufficient-role.
        .use('/api/agents/*', unlessEmbedTurn(authMiddleware(auth)))
        // Hono's `/*` needs at least one more segment, so the bare listing
        // `GET /api/agents` is mounted on its own: without it the listing never
        // sees the session and answers as if every caller were signed out.
        .use('/api/agents', authMiddleware(auth))
        // Account self-service + GDPR routes (D3/D4/D5). authMiddleware
        // attaches the session so the export/delete handlers can read the
        // caller id and return 401 themselves. requireAuth is NOT chained:
        // `/api/account/purge-due` is an internal scheduler trigger and
        // runs without a session.
        .use('/api/account/*', authMiddleware(auth))
        // Favorites routes.
        // authMiddleware attaches the session so the per-user list/add/remove
        // handlers can scope every query to the caller's `userId`. The
        // handlers return 401 themselves when no session is attached, so
        // requireAuth is not chained.
        .use('/api/favorites', authMiddleware(auth))
        // A reader's kept grid arrangements: the handlers answer 401 themselves.
        .use('/api/view-state/*', authMiddleware(auth))
        // The caller's own notifications: the handlers answer 401 themselves.
        .use('/api/notifications', authMiddleware(auth))
        .use('/api/notifications/*', authMiddleware(auth))
        // User directory — the candidate source a `user` field's picker reads.
        // authMiddleware attaches the session; the handler returns 401 itself
        // when there is none, so requireAuth is not chained. Deliberately NOT
        // admin-tier: see the route module for why it is readable by every
        // signed-in account, and why its body carries no email.
        .use('/api/users/*', authMiddleware(auth))
        // Recent items + command-palette search
        // authMiddleware
        // attaches the session so the per-user recent list and the
        // favorited-boost ranking can resolve the caller. Handlers tolerate a
        // missing session, so requireAuth is not chained.
        .use('/api/recent', authMiddleware(auth))
        .use('/api/command-search', authMiddleware(auth))
        // The grouped records search reads as its caller; a visitor reads as one.
        .use('/api/search/records', authMiddleware(auth))
        // Realtime presence. authMiddleware attaches the session so
        // the presence SSE handler can resolve the caller's id + display
        // name. requireAuth is NOT chained — the handler returns 401 itself
        // so the SSE response shape stays under the handler's control.
        .use('/api/realtime/presence', authMiddleware(auth))
        // The app connection: the handler answers 401 itself without a session.
        .use('/api/realtime/connection', authMiddleware(auth))
    : honoWithFunctionSession

  return honoWithAuth
}
