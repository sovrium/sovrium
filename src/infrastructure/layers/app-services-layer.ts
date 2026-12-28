/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { ServerCreationError } from '@/domain/errors/server-creation-error'
import { AgentGuardLive } from '@/infrastructure/ai/agents/agent-guard-live'
import { AiLive } from '@/infrastructure/ai/layer'
import { SpeechServiceLive } from '@/infrastructure/ai/speech/speech-service-live'
import { accountProvisionerFor } from '@/infrastructure/auth/better-auth/account-provisioner-live'
import { NoAuthLayer } from '@/infrastructure/auth/better-auth/auth-service'
import { ConfigOrganizationEngineLive } from '@/infrastructure/auth/better-auth/config-organization-engine-live'
import { invitationIssuerFor } from '@/infrastructure/auth/better-auth/invitation-issuer-live'
import { TypeScriptValidatorLive } from '@/infrastructure/automations/typescript-validator'
import { OAuthStateStoreLive } from '@/infrastructure/connections/oauth-state-store-live'
import { CSSCompilerLive } from '@/infrastructure/css/css-compiler-live'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { AdminDigestSnapshotRepositoryLive } from '@/infrastructure/database/repositories/admin/admin-digest-snapshot-repository-live'
import { BootLedgerRepositoryLive } from '@/infrastructure/database/repositories/admin/boot-ledger-repository-live'
import { AdminAgentConversationsRepositoryLive } from '@/infrastructure/database/repositories/agents/admin-agent-conversations-repository-live'
import { ActivityLogRepositoryLive } from '@/infrastructure/database/repositories/analytics/activity-log-repository-live'
import { AnalyticsRepositoryLive } from '@/infrastructure/database/repositories/analytics/analytics-repository-live'
import { AccountRepositoryLive } from '@/infrastructure/database/repositories/auth/account-repository-live'
import { AuthRepositoryLive } from '@/infrastructure/database/repositories/auth/auth-repository-live'
import { BootstrapTokenRepositoryLive } from '@/infrastructure/database/repositories/auth/bootstrap-token-repository-live'
import { InvitationTokenRepositoryLive } from '@/infrastructure/database/repositories/auth/invitation-token-repository-live'
import { OAuthClientStandingRepositoryLive } from '@/infrastructure/database/repositories/auth/oauth-client-standing-repository-live'
import { OAuthConnectionRepositoryLive } from '@/infrastructure/database/repositories/auth/oauth-connection-repository-live'
import { OAuthServerRepositoryLive } from '@/infrastructure/database/repositories/auth/oauth-server-repository-live'
import { OrganizationApiKeyRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-api-key-repository-live'
import { OrganizationExportRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-export-repository-live'
import { OrganizationInvitationRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-invitation-repository-live'
import { OrganizationLifecycleRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-lifecycle-repository-live'
import { OrganizationMemberRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-member-repository-live'
import { OrganizationRecordsRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-records-repository-live'
import { OrganizationRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-repository-live'
import { OrganizationTeamRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-team-repository-live'
import { AdminAutomationsRepositoryLive } from '@/infrastructure/database/repositories/automations/admin-automations-repository-live'
import { AutomationChainWritesRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-chain-writes-repository-live'
import { AutomationPauseRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-pause-repository-live'
import { AutomationRunOutcomeRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-outcome-repository-live'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import { AdminBucketFilesRepositoryLive } from '@/infrastructure/database/repositories/buckets/admin-bucket-files-repository-live'
import { CommandSearchRepositoryLive } from '@/infrastructure/database/repositories/command-search-repository-live'
import { ConnectionCredentialRequestRepositoryLive } from '@/infrastructure/database/repositories/connections/connection-credential-request-repository-live'
import { ConnectionRepositoryLive } from '@/infrastructure/database/repositories/connections/connection-repository-live'
import { ConnectionTokenRepositoryLive } from '@/infrastructure/database/repositories/connections/connection-token-repository-live'
import { DesignSystemShareRepositoryLive } from '@/infrastructure/database/repositories/design-system/design-system-share-repository-live'
import { StorageFootprintRepositoryLive } from '@/infrastructure/database/repositories/footprint/storage-footprint-repository-live'
import { AdminFormsRepositoryLive } from '@/infrastructure/database/repositories/forms/admin-forms-repository-live'
import { LinkRepositoryLive } from '@/infrastructure/database/repositories/links/link-repository-live'
import { McpAuditRepositoryLive } from '@/infrastructure/database/repositories/mcp/mcp-audit-repository-live'
import { McpInternalsRepositoryLive } from '@/infrastructure/database/repositories/mcp/mcp-internals-repository-live'
import { CalendarFeedTokenRepositoryLive } from '@/infrastructure/database/repositories/tables/calendar-feed-token-repository-live'
import { DataSourceRepositoryLive } from '@/infrastructure/database/repositories/tables/data-source-repository-live'
import { TableRepositoryLive } from '@/infrastructure/database/repositories/tables/table-repository-live'
import { TablesOverviewRepositoryLive } from '@/infrastructure/database/repositories/tables/tables-overview-repository-live'
import { UserEntityListRepositoryLive } from '@/infrastructure/database/repositories/tables/user-entity-list-repository-live'
import { UsersDirectoryRepositoryLive } from '@/infrastructure/database/repositories/tables/users-directory-repository-live'
import { UsersOverviewRepositoryLive } from '@/infrastructure/database/repositories/tables/users-overview-repository-live'
import { ViewStateRepositoryLive } from '@/infrastructure/database/repositories/tables/view-state-repository-live'
import { DevToolsLayerOptional } from '@/infrastructure/devtools'
import { PageRendererLive } from '@/infrastructure/layers/page-renderer-layer'
import { PortAdapters } from '@/infrastructure/layers/port-adapters-layer'
import { LoggerLive, logError } from '@/infrastructure/logging/logger'
import { ContentDirReaderLive } from '@/infrastructure/markdown/content-dir-reader-live'
import { CronSchedulerLive } from '@/infrastructure/scheduling/cron-scheduler-live'
import { PageCacheLive } from '@/infrastructure/server/cache/page-cache-live'
import { RunHistoryJudgeLive } from '@/infrastructure/server/run-history-judge-live'
import { StaticSiteGeneratorLive } from '@/infrastructure/server/static-site-generator-live'
import { StorageLive } from '@/infrastructure/storage/layer'
import { SecurityEventPublisher } from '@/infrastructure/telemetry/security-events/security-event-stream'
import type { Auth as AuthConfig } from '@/domain/models/app/auth'
import type { Auth } from '@/infrastructure/auth/better-auth/auth-service'

/**
 * Auth service for the active config, loaded LAZILY.
 *
 * `createAuthLayer` lives in a module that imports `better-auth`, a large
 * subgraph, while most apps declare no `auth:` block at all. A static import
 * here would make every boot pay for it.
 *
 * `Layer.unwrap` lets the dynamic import sit INSIDE the layer, so the package
 * is loaded during layer construction rather than at module load. Auth-enabled
 * apps pay nothing extra: `Layer.mergeAll` builds its members concurrently, so
 * this resolves alongside the database and CSS layers instead of after them.
 *
 * The import can REJECT — a mangled binary, a partial container image, a build
 * that emitted no chunk — and an app that declared `auth:` must not come up
 * without authentication. `Effect.promise` made that a nameless defect; the
 * typed `catch` below names it, and `Effect.orDie` keeps it fatal rather than
 * widening `createAppServicesLayer`'s `Layer.Error` with a boot error no consumer of a
 * route handler could do anything about.
 *
 * The engine takes its client at construction, so the `Database` is read as the
 * layer builds, from whichever root composes it: the server's owning one for a
 * server's runtime, the unowned one for the boot and the CLI.
 */
const authLayerFor = (authConfig?: AuthConfig): Layer.Layer<Auth, never, Database> =>
  authConfig
    ? Layer.unwrap(
        Effect.tryPromise({
          try: () => import('@/infrastructure/auth/better-auth/layer'),
          catch: (cause) => {
            // The wrapped message below is what the boot prints; the import's own
            // error rides only as a nested `cause`, which the defect rendering
            // does not show. Log it first so a failed boot names what failed.
            logError('[AUTH] Authentication module could not be loaded', cause)
            return new ServerCreationError(
              new Error('Authentication module could not be loaded', { cause })
            )
          },
        }).pipe(
          Effect.zipWith(
            Effect.all([Database, SecurityEventPublisher]),
            (module, [database, events]) => module.createAuthLayer(authConfig, database, events)
          ),
          Effect.orDie
        )
      )
    : NoAuthLayer

// PageRendererLive requires DataSourceRepository — provide it. Static builds
// may not have DATABASE_URL, so the live implementation gracefully returns
// empty results when no database is available; `createStaticBuildLayer` (`app-layer.ts`)
// shares this one declaration.
//
// Hoisted out of `createAppServicesLayer`: neither this nor `DatabaseBackedRepositories`
// below reads `authConfig`, so rebuilding them per call bought nothing and cost
// a stable layer reference for Effect to memoise on. Both reads stay exposed:
// a build's sitemap steers its collection filters through them, and the kept grid
// arrangements a page reads are the ones `/api/view-state/{key}` stores.
export const PageRendererWithDeps = PageRendererLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(DataSourceRepositoryLive, AuthRepositoryLive, ViewStateRepositoryLive)
  )
)

// Ports whose live implementation READS the `Database` service rather than
// reaching the client by themselves (`Layer.effect` + `yield* Database`).
//
// They are NOT given a `Database` here: the requirement stays open on the whole
// app layer, and each of its two roots satisfies it with the database that root
// owns. A server's domain runtime provides the owning `DatabaseLive`
// (`domain-runtime.ts`), so its repositories share the pool that runtime
// acquires and releases; the boot-time and CLI composition (`app-layer.ts`)
// provides the owning-nothing `DatabaseUnownedLive`, because no server owns the
// client there. Providing a `Database` in this file would hand the server's
// runtime a second, unowned one.
const DatabaseBackedRepositories = Layer.mergeAll(
  // `LinkRepository` — the links console and the `link/*` automation steps
  // call the same use-cases, so the port belongs to the app rather than to
  // either caller. `AutomationRuntimeLayer` names this same layer for its own
  // handlers; naming it twice builds it once, and having it HERE is what lets
  // the console route read it off the request instead of relying on the
  // automation runtime to have happened to bring it along.
  LinkRepositoryLive,
  // `AgentGuard` — the agent runtime's limit counters, every agent surface
  // shares: its minute windows in memory, its daily token budget in
  // `system.ai_agent_daily_usage`, read and added to over this database.
  AgentGuardLive,
  // The records a mail-started chain wrote, kept on its root run.
  AutomationChainWritesRepositoryLive,
  // `TableRepository` — the boot undoes the writes of an interrupted run, and a
  // file such a write stored goes only once no record names it.
  TableRepositoryLive
)

// The ports built over the app's ONE auth engine: `AccountProvisioner` (the
// first-admin bootstrap and `sovrium admin create`) and `InvitationIssuer` (the
// pending invitations a seed run issues).
const authPortsFor = (authLayer: Layer.Layer<Auth, never, Database>) =>
  Layer.mergeAll(accountProvisionerFor(authLayer), invitationIssuerFor(authLayer))

// `OrganizationTeamRepository` — the group-management reads layered on top
// of Better Auth's `organization` plugin, scoped to this instance's single
// organization BY CONTRACT so no caller can be written with the wrong
// tenant id. `OrganizationRepository` beside it is the opposite: every
// organisation but that one, for an app declaring `auth.organizations`,
// with its people, the invitations to it and the API keys working in it, and
// the engine the operator's command line opens one with, built on demand.
const OrganizationRepositories = Layer.mergeAll(
  OrganizationTeamRepositoryLive,
  OrganizationRepositoryLive,
  OrganizationLifecycleRepositoryLive,
  OrganizationMemberRepositoryLive,
  OrganizationExportRepositoryLive,
  OrganizationRecordsRepositoryLive,
  OrganizationApiKeyRepositoryLive,
  OrganizationInvitationRepositoryLive,
  ConfigOrganizationEngineLive
)

// `Auth`, plus the `AccountProvisioner` port built over that same instance (the
// first-admin bootstrap creates accounts through the engine, never through a
// row insert). One layer value, named twice, is built once.
const appLayerWithAuth = (authLayer: Layer.Layer<Auth, never, Database>) =>
  Layer.mergeAll(
    authLayer,
    authPortsFor(authLayer),
    PageRendererWithDeps,
    CSSCompilerLive,
    StaticSiteGeneratorLive,
    DevToolsLayerOptional,
    // NOTE: OTel trace export is NOT wired here. It moved to the pre-built unified
    // observability runtime (`observability-runtime.ts`), armed by
    // OTEL_EXPORTER_OTLP_TRACES_ENDPOINT and disposed on shutdown — the app-layer
    // scope closes right after boot, so a scoped tracer wired here would be
    // finalized before it ever exported a span.
    LoggerLive,
    AuthRepositoryLive,
    PortAdapters,
    // `BootstrapTokenRepository` — the boot-time first-admin token flow in
    // `startServer`. A `Layer.succeed`, so naming it here costs the boot nothing.
    BootstrapTokenRepositoryLive,
    // `AnalyticsRepository` — used by the analytics handlers and readers and by
    // the short-link redirect. Carried by the app layer rather than re-provided
    // per call, it is resolved once at boot and handed to every request by the
    // runtime `createServer` owns.
    //
    // Every route folder adds its ports here the same way, rather than running
    // its own per-call runner.
    AnalyticsRepositoryLive,
    // `SpeechService` — chat dictation (`POST /api/ai/transcriptions`). The
    // automation runtime binds the same layer for `ai/transcribe` steps; the
    // body reads `STT_*` once and does no I/O, so naming it twice costs nothing.
    SpeechServiceLive,
    // One port set per route folder whose handlers run through `provideDomain`.
    Layer.merge(AccountRepositoryLive, OAuthConnectionRepositoryLive), // a person's OAuth connections
    CommandSearchRepositoryLive,
    AdminAgentConversationsRepositoryLive,
    AdminBucketFilesRepositoryLive,
    UsersDirectoryRepositoryLive,
    UsersOverviewRepositoryLive,
    // `TablesOverviewRepository` — the live row-count read behind the dashboard
    // `records` tile. Like every other port the admin overview roll-up needs,
    // it is carried here so no block binds it for itself.
    TablesOverviewRepositoryLive,
    UserEntityListRepositoryLive,
    AdminFormsRepositoryLive,
    ConnectionRepositoryLive,
    ConnectionTokenRepositoryLive,
    ConnectionCredentialRequestRepositoryLive,
    OAuthStateStoreLive,
    AdminAutomationsRepositoryLive,
    AutomationPauseRepositoryLive,
    AutomationRunRepositoryLive,
    // `AutomationRunOutcomeRepository` — the boot sweep of runs a stopped server
    // left behind, and the internal trigger routes for that sweep and the
    // hourly failure roll-up.
    AutomationRunOutcomeRepositoryLive,
    // ─── W5b: the ports that unblocked `route-setup/` ──────────────────────
    //
    // Six layers, one wave, one reason: each retired a live `db` handle from a
    // file that answers an HTTP request. They are grouped rather than filed
    // alphabetically because what they have in common is the wave, not the
    // feature — and because the group is what shrinks when a later wave finds a
    // better home for one of them.
    //
    // `OAuthServerRepository` — the RFC 7662 introspection path for PUBLIC
    // clients (`auth-routes.ts`) and the branded consent screen
    // (`oauth-consent-routes.ts`). Read-only; every write to those tables
    // belongs to `@better-auth/oauth-provider`. With it, whether people
    // connected a metadata-document client (`metadata-client-budgets.ts`).
    Layer.merge(OAuthServerRepositoryLive, OAuthClientStandingRepositoryLive),
    OrganizationRepositories,
    // `InvitationTokenRepository` — the one invitation query an HTTP route
    // makes (accept). The other eleven stay with the better-auth-adjacent
    // module that legitimately holds a handle.
    InvitationTokenRepositoryLive,
    // The two MCP stores. `McpAuditRepository` is the tool-call trail;
    // `McpInternalsRepository` is the generic `{schema}_{table}_{list,read}`
    // reader over the admin-internal registry. Both were raw SQL inside the
    // route tree, and one had already shipped a dialect bug there.
    McpAuditRepositoryLive,
    McpInternalsRepositoryLive,
    // `DesignSystemShareRepository` — the public share reader at
    // `/s/design-system/:token`. It was the last route in the tree building its
    // own `Layer.provide(…, DatabaseLive)` per request.
    DesignSystemShareRepositoryLive,
    // `CalendarFeedTokenRepository` — the per-person addresses of a table's
    // calendar feed: minted, replaced and revoked by their owner, and resolved
    // on every poll of `/api/tables/:table/calendar-feed/:token.ics`.
    CalendarFeedTokenRepositoryLive,
    // `BootLedgerRepository` — bound here rather than per request because it
    // has two callers on two paths: the admin reads, through `provideDomain`,
    // and the boot capture, which is no request at all (`startup-database.ts`).
    // `RunHistoryJudge` reads it once per server: what the kept configurations
    // say of the recorded runs is asked by every read of the run history.
    RunHistoryJudgeLive.pipe(Layer.provideMerge(BootLedgerRepositoryLive)),
    // `AdminDigestSnapshotRepository` and `StorageFootprintRepository` — the
    // weekly summary email, which has three callers on three paths: its cron
    // tick, its boot catch-up and its token-gated trigger route. Both are
    // `Layer.succeed`, so naming them here costs the boot nothing.
    AdminDigestSnapshotRepositoryLive,
    StorageFootprintRepositoryLive,
    // `ContentDirReader` — the filesystem half of `infrastructure/markdown/`.
    // The markdown RENDERER needs no port (it is pure, and
    // `presentation-rendering` reaches it directly); the `stat` does.
    ContentDirReaderLive,
    // `PageCache` — the process-local store of rendered page HTML. Same split
    // as the line above: the cache KEY is a pure domain function every layer
    // calls directly, while reading and writing the store is behaviour behind a
    // port. Its state is a module-level singleton, so binding it here hands the
    // runtime the shared store rather than a private copy.
    PageCacheLive,
    DatabaseBackedRepositories,
    ActivityLogRepositoryLive,
    // `AiService` — admissible here only since the Ollama reachability probe
    // moved out of `AiServiceLive`'s layer body (W9a). While the probe ran at
    // construction, this layer reached the network to build itself and a
    // configured-but-unreachable `OLLAMA_BASE_URL` would have cost the boot the
    // full 2 s timeout before the listener bound — which is precisely why the
    // three AI-adjacent route runners kept rebuilding it per request. The body
    // is now pure; the probe happens on the first `chat`/`embed`. It reads the
    // files a chat turn carries from the same storage (one build, memoised).
    AiLive.pipe(Layer.provide(StorageLive)),
    StorageLive,
    TypeScriptValidatorLive,
    // `CronScheduler` — the ONE scoped registry every post-bind registrar arms
    // its jobs on (`server.ts` provides the resolved domain context to all of
    // them). Its scope is the domain runtime's, so disposing the runtime
    // interrupts every job.
    CronSchedulerLive
  )

/**
 * The application's services — every live adapter a use-case or a request
 * reads, EXCEPT the one that builds servers, and EXCEPT the database itself.
 *
 * Two roots compose it, and the split between them is what keeps the import
 * graph one-directional:
 *
 *  - the server's own domain `ManagedRuntime` (`server/domain-runtime.ts`),
 *    which every request runs on, and which provides the `Database` this layer
 *    requires with the owning `DatabaseLive`;
 *  - `createAppLayer` (`layers/app-layer.ts`), the boot-time and CLI
 *    composition that adds `ServerFactoryLive` on top for `startServer` and the
 *    static build, and provides the `Database` with `DatabaseUnownedLive`.
 *
 * `ServerFactoryLive` cannot live here: it builds render apps and listeners,
 * which build a domain runtime from THIS layer, so naming the factory here would
 * close an import loop (factory → render app → domain runtime → this file →
 * factory). A server's runtime has no use for the factory that built it — no request
 * yields `ServerFactory` — so the factory sits one level up instead.
 */
export const createAppServicesLayer = (authConfig?: AuthConfig) =>
  appLayerWithAuth(authLayerFor(authConfig))
