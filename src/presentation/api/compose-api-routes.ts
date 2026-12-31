/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE `/api/*` sequence.
 *
 * Every API route family registers here, in one order, as one row of a table.
 * The ORDER is the contract: Hono runs middleware registered with `.use()`
 * only for routes registered AFTER it, so the request guards and per-path
 * authorisation gates (`api-auth-guards.ts`) come first and every family row
 * follows them. Anything with a life of its own lives beside this file — the boot-state
 * resets, the eco stack, the request guards, the health handler, the authorisation gates
 * and the `/api/admin/*` family — so what is here is the SEQUENCE.
 *
 * No client reads a type off this composition. The islands' typed RPC client
 * reads the three table slugs' own method chains (`api/client.ts`), so method
 * chaining for type inference lives inside those slugs and nowhere here.
 */

import { resolveAnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'
import { getSupportedLanguageCodes } from '@/domain/models/app/languages/language-detection'
import { linkTargets } from '@/domain/models/app/links'
import { METRICS_ROUTE_PATH } from '@/domain/models/process-env/telemetry/metrics-endpoint'
import { createAvatarProfileStore } from '@/infrastructure/auth/better-auth/avatar-profile-store'
import { createOrganizationEngine } from '@/infrastructure/auth/better-auth/organization-engine'
import { FormRenderers } from '@/infrastructure/layers/form-renderer-layer'
import { resetBootState } from '@/infrastructure/server/middleware/boot-state-reset'
import { applyEcoStack } from '@/infrastructure/server/middleware/eco-stack'
import { chainActiveScopeRoutes } from '@/presentation/api/admin/active-scope-routes'
import { chainUserDirectoryRoutes } from '@/presentation/api/admin/user-directory-routes'
import { mayTalkToAgent } from '@/presentation/api/agents/agent-turn-scope'
import { chainAgentApprovalRoutes } from '@/presentation/api/agents/approval-routes'
import { chainAiChatElicitationRoutes } from '@/presentation/api/agents/chat-elicitation-routes'
import { chainAiChatRoutes } from '@/presentation/api/agents/chat-routes'
import { chainAiConversationBranchRoutes } from '@/presentation/api/agents/conversation-branch-routes'
import { chainAgentEmbedRoutes } from '@/presentation/api/agents/embed-routes'
import { chainAiFactsRoutes } from '@/presentation/api/agents/facts-memory-routes'
import { chainAiMcpStatusRoutes } from '@/presentation/api/agents/mcp-status-routes'
import { chainRagRoutes } from '@/presentation/api/agents/rag-routes'
import { chainAgentScheduleRoutes } from '@/presentation/api/agents/schedule-routes'
import { chainAiChatAttachmentRoutes } from '@/presentation/api/ai/attachment-routes'
import { chainAiTranscriptionRoutes } from '@/presentation/api/ai/transcription-routes'
import { chainAnalyticsRoutes } from '@/presentation/api/analytics/routes'
import { chainAccountRoutes } from '@/presentation/api/auth/account-routes'
import { chainExpiredAuthRowsRoutes } from '@/presentation/api/auth/expired-rows-routes'
import { chainOrganizationRoutes } from '@/presentation/api/auth/organization-routes'
import { chainAuthRoutes } from '@/presentation/api/auth/routes'
import { chainScimRoutes } from '@/presentation/api/auth/scim-routes'
import { chainEmailLinkRoutes } from '@/presentation/api/automations/email-link-routes'
import { chainNotificationRoutes } from '@/presentation/api/automations/notification-routes'
import { chainNotificationTriggerRoutes } from '@/presentation/api/automations/notification-trigger-routes'
import { chainAutomationRoutes } from '@/presentation/api/automations/routes'
import { chainRunRetentionRoutes } from '@/presentation/api/automations/run-retention-routes'
import { chainBucketRoutes } from '@/presentation/api/buckets/routes'
import { chainConnectionRoutes } from '@/presentation/api/connections/routes'
import {
  chainPagePasswordDoors,
  isPageUnlocked,
} from '@/presentation/api/forms/page-password-routes'
import { chainFormRoutes } from '@/presentation/api/forms/routes'
import { authMiddleware, requireAuth } from '@/presentation/api/middleware/auth'
import { callerTableReaders } from '@/presentation/api/pages/caller-table-reader'
import { signaturePadReader } from '@/presentation/api/pages/signature-pad-reader'
import { commandSearchRateLimitMiddleware } from '@/presentation/api/search/command-search-rate-limit'
import { chainFavoriteRoutes } from '@/presentation/api/search/favorites-routes'
import { type PageReaderResolver } from '@/presentation/api/search/page-reader'
import { chainPageSearchRoutes } from '@/presentation/api/search/page-search-routes'
import { chainRecentRoutes } from '@/presentation/api/search/recent-routes'
import { chainRecordSearchRoutes } from '@/presentation/api/search/record-search-routes'
import { chainCommandSearchRoutes } from '@/presentation/api/search/routes'
import { chainSignatureRoutes } from '@/presentation/api/signatures/routes'
import { chainActivityRoutes } from '@/presentation/api/tables/activity-feed-routes'
import { chainBatchReadRoutes } from '@/presentation/api/tables/batch-reads'
import { chainDatabaseFunctionRoutes } from '@/presentation/api/tables/database-function-routes'
import { chainReadModelRoutes } from '@/presentation/api/tables/read-model-handlers'
import { chainRealtimeRoutes } from '@/presentation/api/tables/realtime-routes'
import { chainRecordTemplateRoutes } from '@/presentation/api/tables/record-template-routes'
import { chainTableRoutes } from '@/presentation/api/tables/routes'
import { chainTableRetentionRoutes } from '@/presentation/api/tables/table-retention-routes'
import { chainViewStateRoutes } from '@/presentation/api/tables/view-state-routes'
import { chainWebhookOutboxRoutes } from '@/presentation/api/tables/webhook-outbox-routes'
import { chainAdminApiRoutes } from './admin/routes'
import { applyApiAuthGuards } from './middleware/api-auth-guards'
import { refuseNonJsonAiBodies } from './middleware/json-body'
import { servesApp } from './middleware/key-limits-gate'
import { handleHealthCheck } from './server/health-routes'
import { handleMetricsScrape } from './server/metrics-routes'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
// Type-only: the value arrives as the `auth` parameter of `createApiRoutes`.
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'
import type { Hono } from 'hono'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/**
 * What `createHonoApp` hands the API routes beside the auth instance.
 *
 * `getSession` is the router's own session reader, so the page searches filter
 * by the same `checkPageAccess` input a visit is judged on. `runAsServerWrite`
 * comes from the auth runtime loaded at boot (type-only here): SCIM creates an
 * account as the server's own write through it. `env` is the environment the
 * runtime's services hold (`ProcessEnv`), read by the families that decide at
 * mount time whether they serve at all, and by the request guards for their
 * deadlines and limits.
 */
export interface ApiRouteOptions {
  readonly getSession?: PageReaderResolver | undefined
  readonly runAsServerWrite?: AuthRuntime['runAsServerWrite'] | undefined
  readonly env: ProcessEnvShape
}

/**
 * One row of the sequence: registers its routes or middleware on the app.
 * Hono's `get`/`use`/`on`/`route` register on the instance they are called on
 * and return it, so every row writes the SAME app and nothing is threaded
 * through. A row's return value is ignored.
 */
type RouteStep = (hono: Hono) => unknown

/**
 * The analytics family's settings, or `undefined` when analytics is off (not
 * configured, or `false`): then no `/api/analytics/*` route is registered and
 * every such path answers 404.
 */
const analyticsRouteConfig = (app: App) => {
  if (app.analytics === undefined || app.analytics === false) return undefined
  const settings = typeof app.analytics === 'object' ? app.analytics : undefined
  return {
    appName: app.name,
    retentionDays: settings?.retentionDays,
    excludedPaths: settings?.excludedPaths,
    languages: getSupportedLanguageCodes(app),
    // `audience-only` unless the operator wrote `profile: full`.
    profile: resolveAnalyticsProfile(app.analytics),
    // Lets `/api/analytics/targets` name the destination each recorded
    // `targetIndex` resolves to; an index the current list no longer covers
    // reports null rather than being dropped from the split.
    resolveLinks: () =>
      (app.links ?? []).map((link) => ({
        slug: link.slug,
        destinations: linkTargets(link).map((target) => target.to),
      })),
    // The read endpoints admit the app's top role beside `admin`.
    app,
  }
}

/**
 * The session the RAG and agent-facts routes judge. `rebuild` and `search`
 * enforce their own gates inside `agents/rag-routes.ts` (so 401 stays distinguishable
 * from 403/404), which requires the session to be ATTACHED first — without
 * the middleware a gate reads no session even for a caller holding a valid
 * cookie, and would 401 every caller. `config` and `status` name the knowledge
 * directory's files and the embedding model, so they require a session
 * outright. Nothing is registered without auth.
 */
const guardRagRoutes = (hono: Hono, auth: AuthInstance | undefined): void => {
  if (auth === undefined) return
  hono
    .use('/api/ai/rag/rebuild', authMiddleware(auth))
    .use('/api/ai/rag/search', authMiddleware(auth))
    .use('/api/ai/rag/status', authMiddleware(auth))
    .use('/api/ai/rag/config', authMiddleware(auth))
    .use('/api/ai/agents/*', authMiddleware(auth))
    .use('/api/ai/rag/status', requireAuth())
    .use('/api/ai/rag/config', requireAuth())
}

/**
 * Every `/api/*` registration, in order. Each family is always registered
 * unless its row says otherwise; a family whose entity is not declared answers
 * 404 from its handler, so the API shape stays stable across configurations.
 */
const apiRouteSteps = (
  app: App,
  auth: AuthInstance | undefined,
  { getSession, runAsServerWrite, env }: ApiRouteOptions
): readonly RouteStep[] => {
  const analytics = analyticsRouteConfig(app)
  return [
    applyEcoStack,
    // Which app a request is served by, for the limits of the API key it carries.
    (hono) => hono.use('*', servesApp(app)),
    (hono) => hono.get('/api/health', async (c) => handleHealthCheck(c, app, auth)),
    // Transport guards, rate limits, session extraction and every per-path
    // authorisation gate, as one block, ahead of every family below.
    (hono) => applyApiAuthGuards(hono, app, auth, env),
    // The Prometheus scrape: behind the per-address ceiling and the request
    // guards, and no session guard covers its path, so its token is the only key.
    (hono) => hono.get(METRICS_ROUTE_PATH, handleMetricsScrape),
    // Every AI and agent route takes JSON, a file route aside (`json-body.ts`).
    refuseNonJsonAiBodies,
    // Tables first: the session is on `c.var.session`; `app` maps tableId → name.
    // A signature is judged on the page it names, read as a page request reads it.
    (hono) =>
      chainTableRoutes(hono, app, {
        ...{ getSession, isPageUnlocked },
        padReader: (c) => signaturePadReader(c, app, hono),
      }),
    // Several record reads in one request, each sent through this app as its GET.
    chainBatchReadRoutes,
    // A declared read across tables, as its caller (`read-model-handlers.ts`).
    (hono) => chainReadModelRoutes(hono, app),
    (hono) => chainActivityRoutes(hono, app),
    (hono) => chainDatabaseFunctionRoutes(hono, app),
    (hono) => (analytics === undefined ? hono : chainAnalyticsRoutes(hono, analytics)),
    // Webhook triggers + run history; an unknown automation is a handler 404.
    (hono) => chainAutomationRoutes(hono, app, getSession),
    chainEmailLinkRoutes,
    // OAuth2 connections: `app.connections[]` configures providers; per-user
    // tokens persist to system.connection_tokens, encrypted at rest.
    (hono) => chainConnectionRoutes(hono, app),
    // Files, with per-bucket public/private enforcement.
    (hono) => chainBucketRoutes(hono, app),
    // Standalone forms (GET /forms/:name, custom-path aliases, submissions).
    // The renderers are injected here, at the composition root, so the form
    // routes hold no rendering code; the caller's table answer narrows a form
    // page as an embedded form.
    (hono) =>
      chainFormRoutes(
        hono,
        app,
        {
          ...FormRenderers,
          readTableAsCaller: (c) => callerTableReaders(c, app).readTableAsCaller,
        },
        env
      ),
    // A shared password typed at a page's prompt (`pages[].access.password`).
    (hono) => chainPagePasswordDoors(hono, app),
    // Every `/api/admin/*` read. See `admin/routes.ts`.
    (hono) => chainAdminApiRoutes(hono, app),
    // AI chat (503 when no `AI_PROVIDER`), dictation, attachments, answering an
    // agent's question, then editing a question / regenerating an answer.
    (hono) => chainAiChatRoutes(hono, app),
    // An agent embedded on another website: its launcher, widget page and turns.
    (hono) => chainAgentEmbedRoutes(hono, app, env),
    (hono) => chainAiTranscriptionRoutes(hono, app),
    (hono) =>
      chainAiChatAttachmentRoutes(hono, app, { getSession, isPageUnlocked, mayTalkToAgent }),
    chainAiChatElicitationRoutes,
    (hono) => chainAiConversationBranchRoutes(hono, app),
    // MCP status (JSON 404 while the MCP env vars are unset; the JSON-RPC
    // `/mcp` route is `setupMcpRoutes`'), agent execution + approvals, schedules.
    (hono) => chainAiMcpStatusRoutes(hono, app),
    (hono) => chainAgentApprovalRoutes(hono, app),
    (hono) => chainAgentScheduleRoutes(hono, app),
    (hono) => guardRagRoutes(hono, auth),
    (hono) => chainRagRoutes(hono, app),
    // Per-agent learned facts, behind the `/api/ai/agents/*` session above.
    (hono) => chainAiFactsRoutes(hono, app),
    // Session validation lives in the handlers, so 401/403/404 stay distinct.
    (hono) => chainActiveScopeRoutes(hono, app),
    // Account self-service + GDPR export, delete and the purge-due scheduler.
    (hono) => chainAccountRoutes(hono, app, createAvatarProfileStore(auth)),
    // Customer organisations, registered only when `auth.organizations` is declared.
    (hono) =>
      chainOrganizationRoutes(hono, app, auth, {
        engineOver: createOrganizationEngine,
        getSession,
      }),
    // Signing evidence for administrators: the evidence file, the export, erasure.
    (hono) => chainSignatureRoutes(hono, app),
    // Internal scheduler triggers: operator notifications, the webhook outbox,
    // table and run-history retention, expired sign-in rows. 404 without the
    // scheduler token.
    (hono) => chainNotificationTriggerRoutes(hono, app),
    (hono) => chainWebhookOutboxRoutes(hono, app),
    (hono) => chainTableRetentionRoutes(hono, app),
    (hono) => chainRecordTemplateRoutes(hono, app),
    chainRunRetentionRoutes,
    chainExpiredAuthRowsRoutes,
    (hono) => chainFavoriteRoutes(hono, app),
    // A reader's kept grid arrangements; a store judges the page by the router's session reader.
    (hono) => chainViewStateRoutes(hono, app, getSession),
    (hono) => chainNotificationRoutes(hono, app),
    (hono) => chainUserDirectoryRoutes(hono, app),
    (hono) => chainRecentRoutes(hono, app),
    // The palette's per-IP ceiling, ahead of its handlers and outside the auth
    // guards: both routes are reachable anonymously, so the limiter must hold
    // with and without auth, and a refused request never reaches the fan-out.
    (hono) =>
      hono
        .use('/api/command-search', commandSearchRateLimitMiddleware)
        .use('/api/search/pages', commandSearchRateLimitMiddleware)
        .use('/api/search/records', commandSearchRateLimitMiddleware),
    (hono) => chainCommandSearchRoutes(hono, app, getSession),
    (hono) => chainPageSearchRoutes(hono, app, getSession),
    (hono) => chainRecordSearchRoutes(hono, app),
    (hono) => chainRealtimeRoutes(hono, app, getSession),
    // SCIM provisioning, registered only when `auth.scim` is declared.
    (hono) => chainScimRoutes(hono, app, auth, { runAsServerWrite, env }),
    // Role-manipulation prevention.
    (hono) => chainAuthRoutes(hono, app, auth),
  ]
}

/**
 * Register every `/api/*` route on `honoApp`, in the order that is the contract.
 *
 * @param app - Validated application configuration from AppSchema
 * @param honoApp - Hono instance to register the routes on
 * @param auth - Built once in `createHonoApp` and passed in, so Better Auth is
 *   not loaded on a boot without `app.auth`. `undefined` exactly then.
 * @param options - The router's session reader, the server-write runner and
 *   the environment ({@link ApiRouteOptions}).
 * @returns `honoApp`, with every API route registered
 */
export const createApiRoutes = (
  app: App,
  honoApp: Hono,
  auth: AuthInstance | undefined,
  options: ApiRouteOptions
): Hono => {
  // Reset every in-process singleton that must not outlive this boot.
  resetBootState()
  apiRouteSteps(app, auth, options).forEach((step) => step(honoApp))
  return honoApp
}
