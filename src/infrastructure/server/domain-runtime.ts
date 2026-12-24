/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server-owned domain `ManagedRuntime` — the runtime that holds the
 * application's services for as long as the listener is bound.
 *
 * Contract, and it is the load-bearing one of the Effect programme:
 *
 * > **The domain `ManagedRuntime` is owned by the `ServerInstance`**: created in
 * > `createServer`, handed to route setup as a parameter, disposed in
 * > `createStopEffect`. **Never a module-level singleton.**
 *
 * ### Why never a singleton
 *
 * `serverMode: 'inprocess'` boots the server INSIDE the Playwright worker, many
 * times per process — `[internal ref]` calls
 * `resetDbCache()` on every boot for exactly this class of contamination. A
 * module-level runtime frozen on the first app's `auth` config would then serve
 * every later spec, and the failure would read as a flaky test rather than as a
 * shared-state bug. Everything here is therefore a factory or takes the context
 * as an argument; no module in this file holds a runtime.
 *
 * ### Why the context is resolved once, at boot, rather than per request
 *
 * {@link createDomainRuntime} is lazy: nothing is built until the first
 * `context()`/`run*`. `createServer` resolves it ONCE, before the listener
 * binds, and publishes the resolved {@link DomainContext} — not the runtime — to
 * every request. Three reasons, in order of weight:
 *
 *  1. **A layer build failure stays a boot failure.** `ManagedRuntime` memoises
 *     its build, INCLUDING a failed one, so a lazily-built runtime that hit a
 *     transient outage on its first request would be poisoned for the life of
 *     the process. Resolving at boot keeps today's semantics: a storage backend
 *     that will not open refuses the boot, loudly, with the message shipped
 *     specs assert on.
 *  2. **No request ever pays a layer build.** The per-request cost is a context
 *     lookup, not a `Layer` construction — which is the whole point of retiring
 *     the per-folder `effect-runner.ts` files, each of which rebuilt its layers
 *     on every call.
 *  3. It is what makes `app-layer.test.ts`'s better-auth laziness probe
 *     meaningful: a no-auth boot now builds the whole domain layer, so "zero
 *     `better-auth` modules loaded" is a claim about the runtime rather than
 *     about a runtime nobody built.
 *
 * ### `--watch`
 *
 * A hot swap KEEPS the runtime. Of everything the runtime reads off the config,
 * `app.auth`, `app.tables` and `app.agents` are all in `RESTART_KEYS`
 * (`application/use-cases/config/classify-config-change.ts`), so a save that
 * could invalidate the runtime forces a full restart by construction rather
 * than by care. A full restart stops the server, which disposes the runtime,
 * and the next `createServer` builds a fresh one.
 */

import { Context, Effect, Layer as LayerModule, ManagedRuntime } from 'effect'
import { AgentSkills, type AgentSkillsShape } from '@/application/ports/services/agent-skills'
import {
  calledByOf,
  depthsOf,
  InProcessCaller,
  InProcessDepths,
  selfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import { AssetStore, type AssetStoreShape } from '@/application/ports/services/asset-store'
import { CallerFactsMemo, type CallerFacts } from '@/application/ports/services/identity-stamp'
import {
  WRITE_CONTEXT_VARIABLE,
  WriteContext,
  type WriteContextShape,
} from '@/application/ports/services/write-context'
import { refineAiComputeField } from '@/application/use-cases/ai/refine-field'
import { sessionLimitsOf } from '@/domain/models/app/auth/session-limits-service'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import { makeMcpClientLayer } from '@/infrastructure/ai/mcp-client/mcp-client-live'
import { makeDesignKitAssetsLive } from '@/infrastructure/assets/design-kit-assets-live'
import { makeIdentityStampLive } from '@/infrastructure/auth/identity-stamp-live'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { CodeReadModelAdmissionLive } from '@/infrastructure/automations/code-read-model-admission-live'
import { makeRunHoldLayer } from '@/infrastructure/automations/run-hold-check-live'
import { AutomationRuntimeLayer } from '@/infrastructure/automations/runtime-layer'
import { FolderWatchLive } from '@/infrastructure/computer/computer-folder-watch-live'
import { makeComputerFoldersAnnounceLayer } from '@/infrastructure/computer/computer-folders-announce'
import { SmsSenderLive } from '@/infrastructure/connections/sms-sender-live'
import { makeTableSourceLayer } from '@/infrastructure/connections/sql-source/table-source-live'
import { TimestampAuthorityLive } from '@/infrastructure/crypto/timestamp-authority-live'
import { VisitorSecretLive } from '@/infrastructure/crypto/visitor-secret-live'
import { makeAiComputeListenerLayer } from '@/infrastructure/database/ai-compute-listener'
import { makeAiKnowledgeListenerLayer } from '@/infrastructure/database/ai-knowledge-listener'
import { DatabaseLive } from '@/infrastructure/database/drizzle/layer'
import { AdminSearchRepositoryLive } from '@/infrastructure/database/repositories/admin-search-repository-live'
import { AiActivityLogRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-activity-log-repository-live'
import { AiAgentDailyUsageRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-agent-daily-usage-repository-live'
import { AiFactsRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-facts-repository-live'
import { AiMemberUsageRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-member-usage-repository-live'
import { AiMemoryRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-memory-repository-live'
import { ApprovalRepositoryLive } from '@/infrastructure/database/repositories/ai/approval-repository-live'
import { ChatAttachmentRepositoryLive } from '@/infrastructure/database/repositories/ai/chat-attachment-repository-live'
import { AccessRequestRepositoryLive } from '@/infrastructure/database/repositories/auth/access-request-repository-live'
import { InviteLinkRepositoryLive } from '@/infrastructure/database/repositories/auth/invite-link-repository-live'
import { SessionLifetimeRepositoryLive } from '@/infrastructure/database/repositories/auth/session-lifetime-repository-live'
import { UserPresenceRepositoryLive } from '@/infrastructure/database/repositories/auth/user-presence-repository-live'
import { InboundEmailRepositoryLive } from '@/infrastructure/database/repositories/automations/inbound-email-repository-live'
import { BookingRepositoryLive } from '@/infrastructure/database/repositories/forms/booking-repository-live'
import { FormClockRepositoryLive } from '@/infrastructure/database/repositories/forms/form-clock-repository-live'
import { FormOpeningRepositoryLive } from '@/infrastructure/database/repositories/forms/form-opening-repository-live'
import { FormSubmissionRepositoryLive } from '@/infrastructure/database/repositories/forms/form-submission-repository-live'
import { SignatureChallengeRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-challenge-repository-live'
import { SignatureEvidenceRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-evidence-repository-live'
import { SignatureReminderRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-reminder-repository-live'
import { CellColorsRepositoryLive } from '@/infrastructure/database/repositories/tables/cell-colors-repository-live'
import { DatabaseFunctionRepositoryLive } from '@/infrastructure/database/repositories/tables/database-function-repository-live'
import { DynamicRecordRepositoryLive } from '@/infrastructure/database/repositories/tables/dynamic-record-repository-live'
import { ReadModelQueryRepositoryLive } from '@/infrastructure/database/repositories/tables/read-model-query-repository-live'
import { ReadStateRepositoryLive } from '@/infrastructure/database/repositories/tables/read-state-repository-live'
import { RecordWriteUnitLive } from '@/infrastructure/database/repositories/tables/record-write-unit-repository-live'
import { TemplateRunRepositoryLive } from '@/infrastructure/database/repositories/tables/template-run-repository-live'
import { UpsertMatchRepositoryLive } from '@/infrastructure/database/repositories/tables/upsert-match-repository-live'
import { DerivedIndexReconcilerLive } from '@/infrastructure/database/schema/derived-index-reconciler-live'
import { SignatureEvidenceRecorderLive } from '@/infrastructure/database/signature-evidence-recorder-live'
import { InboundMailParserLive } from '@/infrastructure/email/inbound/inbound-mail-parser-live'
import { PdfSealerLive } from '@/infrastructure/export/pdf-sealer-live'
import { SignaturePdfLive } from '@/infrastructure/export/signature-pdf-live'
import { ViewExportLimitsLive } from '@/infrastructure/export/view-export-limits-live'
import { FormResultsCacheLive } from '@/infrastructure/forms/form-results-cache-live'
import { createAppServicesLayer } from '@/infrastructure/layers/app-services-layer'
import { EnvironmentLayer } from '@/infrastructure/layers/server-env-layer'
import { logError } from '@/infrastructure/logging/logger'
import { RunOwnerLive } from '@/infrastructure/process/server-life'
import { OnlinePeopleLive } from '@/infrastructure/realtime/online-people-live'
import { realtimeHubLiveFor } from '@/infrastructure/realtime/realtime-hub-live'
import { MetricsExpositionLive } from '@/infrastructure/telemetry/metrics-exposition-live'
import { SecurityEventStreamLive } from '@/infrastructure/telemetry/security-events/security-event-stream'
import { makeBusyTimesLayer } from './busy-times-prefetch'
import { foreignWritesLayerFor } from './cache/foreign-writes-live'
import { readSetCacheLayerFor } from './cache/read-set-cache-live'
import { readsInFlightLayerFor } from './cache/reads-in-flight-live'
import { makeFormClockSweepLayer } from './form-clock-sweep'
import { recordShareLayers } from './record-share-sweep'
import { serverStateLayer, type ServerStateShape } from './server-state'
import type { App } from '@/domain/models/app'
import type { Layer } from 'effect'
import type { Context as HonoContext } from 'hono'

/**
 * Everything the runtime holds: the shared application services, plus the two
 * PostgreSQL `LISTEN`/`NOTIFY` connections whose lifetime is the server's.
 *
 * The listeners are here rather than in `createAppServicesLayer` for one reason —
 * `createAppServicesLayer` takes only `app.auth`, while they need the tables, the agent
 * knowledge bindings and the app name. Widening that signature would have
 * reached every one of its callers (`src/index.ts`, the static build, the
 * better-auth laziness probe) for a resource none of them owns. Composing here
 * keeps the insertion to this file.
 *
 * They are scoped layers (standing rule E3): `Effect.acquireRelease` over
 * a `pg` `Client`, released when this runtime is disposed. Nothing yields them
 * — they are subscriptions, not services a request consumes — but a layer has
 * to provide something to be nameable in a merged list, so each reports whether
 * it actually managed to `LISTEN`.
 *
 * ### Why the automation runtime is here too
 *
 * `AutomationRuntimeLayer` is the single, deliberate composition of the
 * automation engine's services, and its own header records why there must be
 * exactly one: a previous smaller twin made a handler work from a webhook
 * trigger and fail from a record trigger, a difference no type caught. Merging
 * it HERE, rather than at each entry point, is what makes that single
 * composition reachable from the four entry points that hold no request —
 * the cron scheduler, the Better Auth hooks, the MCP tool dispatcher and the
 * comment-trigger dispatcher — which is what let the last route-folder runners
 * retire.
 *
 * It is a partial superset of `createAppServicesLayer`: `AuthRepository`,
 * `AnalyticsRepository`, the two connection repositories, the automation pause
 * and run repositories, `AiService`, `StorageService` and
 * `ImageTransformService` appear in both. Naming a layer twice builds it once —
 * Effect memoises by layer identity — and both names resolve to the same
 * module-level `Layer`, so there is no second implementation to disagree with
 * the first.
 */
/**
 * What the host building a runtime brings: the public directory its design
 * kit reads (the app's logo), and whether it is a server's own boot.
 */
interface DomainRuntimeHost {
  readonly publicDir?: string
  readonly atServerBoot?: boolean
  /** The state of the server a `--watch` restart replaces; absent, the server starts fresh. */
  readonly carriedState?: ServerStateShape
}

/**
 * The results summaries this server computed, reused while a form's answers
 * are unchanged; the counts an emailed view and a view's feed are bound by; a
 * submission's records, ledger row and group rows, written in one transaction;
 * the ceiling on code read-model runs at once; and the one reconciliation of
 * the derived indexes a PostgreSQL server runs once it listens, interrupted
 * when this runtime is disposed. Each is this server's own, built once with
 * its runtime.
 */
const PerServerLimits = LayerModule.mergeAll(
  FormResultsCacheLive,
  ViewExportLimitsLive,
  RecordWriteUnitLive,
  CodeReadModelAdmissionLive,
  DerivedIndexReconcilerLive
)

/**
 * The answers a server keeps between writes, with what makes them safe to keep:
 * what other processes wrote to its database; and the reads it is computing
 * now, shared by identical readers. All at a server's own boot only; anywhere
 * else nothing is kept, shared or trusted.
 */
const keptAnswersLayerFor = (host: DomainRuntimeHost) =>
  LayerModule.mergeAll(
    foreignWritesLayerFor(host),
    readSetCacheLayerFor(host),
    readsInFlightLayerFor(host)
  )

/**
 * What runs at a server's own boot only: the sweep of the clocks of forms no longer
 * timed, and, on a shared PostgreSQL database, the renewed hold on the runs this
 * server works on and the check before a run's next step (`run-hold-check-live.ts`).
 */
const atServerBootLayersFor = (app: App | undefined, host: DomainRuntimeHost) => {
  const atServerBoot = host.atServerBoot === true
  return LayerModule.mergeAll(
    makeFormClockSweepLayer(app, { atServerBoot }),
    makeRunHoldLayer({ atServerBoot }),
    // The folder names the config uses, told to the desktop app ([internal ref] D4).
    makeComputerFoldersAnnounceLayer(app, { atServerBoot }),
    // The clock the folder triggers look at their folders on, held for the server's life (D7).
    FolderWatchLive
  )
}

/**
 * What this runtime alone holds: its in-memory state (carried over from the
 * server a `--watch` restart replaces), and the name it owns its automation runs
 * under, drawn with it and never carried (`server-life.ts`): another runtime of
 * this process, or the one a restart boots, has its own.
 */
const perRuntimeLayerFor = (host: DomainRuntimeHost) =>
  LayerModule.mergeAll(serverStateLayer(host.carriedState), RunOwnerLive)

/**
 * The scrape reading, given this server's scheduler: the same instance the
 * runs take their slots from (a layer named twice in one runtime is built once).
 */
const MetricsScrapeLive = MetricsExpositionLive.pipe(LayerModule.provide(AutomationSchedulerLive))

const domainLayerFor = (
  app: App | undefined,
  assets: AssetStoreShape | undefined,
  skills: AgentSkillsShape | undefined,
  host: DomainRuntimeHost
) =>
  LayerModule.mergeAll(
    // The private assets this server's boot loaded (an empty store when none).
    LayerModule.succeed(AssetStore, assets ?? AssetStore.defaultValue()),
    // The agent skills this server's boot indexed (none when no agent lists one).
    LayerModule.succeed(AgentSkills, skills ?? AgentSkills.defaultValue()),
    // The environment every use-case reads (`yield* ProcessEnv`), and the
    // server's values decoded from it once (`yield* ServerEnv`).
    EnvironmentLayer,
    // Security events to the operator's SIEM, read from this runtime's environment,
    // flushed on release; provided to the app's services too, so the auth instance
    // its use-cases call publishes through this runtime's stream.
    createAppServicesLayer(app?.auth).pipe(
      LayerModule.provideMerge(SecurityEventStreamLive.pipe(LayerModule.provide(EnvironmentLayer)))
    ),
    AutomationRuntimeLayer,
    // The form-submission extras that are NOT in the automation runtime:
    // the submission ledger, and the analytics/table/data-source services a
    // submission shares with it. Only `FormSubmissionRepository` is genuinely
    // additional; the rest are named by `AutomationRuntimeLayer` already and
    // are left to it.
    FormSubmissionRepositoryLive,
    // This server's own caches, bounds and ceilings (`PerServerLimits`).
    PerServerLimits,
    // When a signed-in respondent first opened a timed form (`availability.timeLimit`),
    // and, on a server's boot only, the sweep of the clocks of forms no longer
    // declared or no longer timed (`form-clock-sweep.ts` says why only there). Then the busy
    // times read from the hosts' calendars, kept per process, each source read at a boot.
    LayerModule.mergeAll(FormClockRepositoryLive, makeBusyTimesLayer(app, host)),
    // What the engine saw of each form an `event: opened` trigger watches; the places of
    // appointment questions, and their private links' digests.
    LayerModule.mergeAll(FormOpeningRepositoryLive, BookingRepositoryLive),
    atServerBootLayersFor(app, host),
    // The AI route folder's repositories. `AiService` itself already arrives
    // through `createAppServicesLayer`.
    AiMemoryRepositoryLive,
    LayerModule.mergeAll(AiFactsRepositoryLive, AiMemberUsageRepositoryLive), // what each member spent
    ChatAttachmentRepositoryLive,
    LayerModule.mergeAll(AiActivityLogRepositoryLive, AiAgentDailyUsageRepositoryLive),
    LayerModule.mergeAll(DynamicRecordRepositoryLive, ReadModelQueryRepositoryLive),
    // How far each person has read each parent record of a `readState` relationship, and the
    // colours set by hand on a table's cells.
    LayerModule.mergeAll(ReadStateRepositoryLive, CellColorsRepositoryLive),
    // The merge-field lookups an upsert's gates read; the record templates' repeat ledger.
    LayerModule.mergeAll(UpsertMatchRepositoryLive, TemplateRunRepositoryLive),
    // When each person's last realtime connection closed (`auth.presence.lastSeen`); the
    // calls of the app's database functions.
    LayerModule.mergeAll(UserPresenceRepositoryLive, DatabaseFunctionRepositoryLive),
    // The pending access requests and the open invite links (`auth.accessRequests`, `auth.inviteLinks`).
    LayerModule.mergeAll(AccessRequestRepositoryLive, InviteLinkRepositoryLive),
    // A session's age and last use, judged by `auth.sessions` for an open connection; records
    // shared with a person or group.
    LayerModule.mergeAll(SessionLifetimeRepositoryLive, recordShareLayers(app, host)),
    LayerModule.mergeAll(OnlinePeopleLive, makeIdentityStampLive(app)), // + the identity stamp
    // The agent-approval mirror, reached from the cron-driven schedule runner
    // as well as from the approval routes.
    ApprovalRepositoryLive,
    // The operator console's global search index (`GET /api/admin/search`).
    AdminSearchRepositoryLive,
    // The evidence a captured signature writes in its record update's transaction.
    SignatureEvidenceRecorderLive,
    // The evidence chains of signing requests: read, appended, erased.
    SignatureEvidenceRepositoryLive,
    // The one-time codes of signers, and the per-address signing budgets.
    SignatureChallengeRepositoryLive,
    // The reminders of signers who have not signed, and the text messages their codes travel in.
    SignatureReminderRepositoryLive,
    LayerModule.mergeAll(SmsSenderLive, InboundMailParserLive, InboundEmailRepositoryLive), // + received mail
    // The signed document's marks and the proof file of a completed request.
    SignaturePdfLive,
    // The organisation seal and the timestamp authority a completion seals with (`SIGNATURE_*`).
    PdfSealerLive,
    TimestampAuthorityLive,
    makeAiComputeListenerLayer(app, refineAiComputeField),
    makeAiKnowledgeListenerLayer(app),
    // The external MCP servers the operator declared (`MCP_CLIENT_SERVERS`), and the outside
    // databases the tables read: opened at boot, closed with this runtime, each with its boot refusals.
    LayerModule.mergeAll(makeMcpClientLayer(app), makeTableSourceLayer(app)),
    // Channels, presence, connection caps and their sweeps: one hub per server,
    // its re-check judging the app's session limits.
    // Read with the environment: a session whose identity provider is no longer on has ended.
    realtimeHubLiveFor(sessionLimitsOf(app?.auth, buildEnvLookup(app?.env, process.env))),
    // The visitor secret, the scrape reading, and (a server's boot) what other processes wrote.
    LayerModule.mergeAll(VisitorSecretLive, MetricsScrapeLive, keptAnswersLayerFor(host)),
    // The design-system bundle's files, able to read this server's public
    // directory (the app's logo). LAST, so it replaces the directory-less
    // adapter `createAppServicesLayer` names: a later layer's service wins.
    makeDesignKitAssetsLive(host.publicDir)
  ).pipe(
    // This server's in-memory state (`server-state.ts`): the bounds, queues and
    // clocks the Lives above read, built once per runtime and released with it
    // (carried over from the server a `--watch` restart replaces); and its name.
    LayerModule.provideMerge(perRuntimeLayerFor(host)),
    // The database client, owned by this runtime: acquired first, released
    // last, so the pool exists before any layer above builds and closes only
    // after every one of them has released (`drizzle/layer.ts`).
    LayerModule.provideMerge(DatabaseLive)
  )

/** The domain layer a server runtime provides, as one type. */
type DomainLayer = ReturnType<typeof domainLayerFor>

/**
 * Every service the server runtime carries.
 *
 * Derived from {@link domainLayerFor} rather than enumerated, so a layer added
 * to `createAppServicesLayer` is available to routes without a second list drifting
 * behind it.
 */
export type DomainServices = Layer.Success<DomainLayer>

/** What building the domain layer can fail with. Surfaced at boot, never per request. */
type DomainLayerError = Layer.Error<DomainLayer>

/** The server's runtime. One per `ServerInstance`, disposed with it. */
export type DomainRuntime = ManagedRuntime.ManagedRuntime<DomainServices, DomainLayerError>

/** The resolved services, as handed to every request. */
export type DomainContext = Context.Context<DomainServices>

/**
 * Build a domain runtime for one server.
 *
 * Lazy — no layer is constructed until the first `context()` or `run*`. The
 * caller owns it and releases it through {@link disposeDomainRuntime}: a
 * listener does so in `createStopEffect`, after the socket drain; a render app
 * does so in the `dispose` it hands back (`render-app.ts`).
 *
 * Takes the WHOLE `App` (not just `app.auth`) because the scoped listener
 * layers read the tables and the agent knowledge bindings. `undefined` builds a
 * runtime with no auth and both listeners inert, which is what the unit tests
 * and any config-less harness want. `atServerBoot` is set by a server's own
 * boot alone: it runs the housekeeping that may delete what another config
 * still needs (the clocks of timed forms), so a CLI verb, a static build and a
 * unit test build without it.
 */
// `DomainRuntime` is a local alias for an Effect-owned `ManagedRuntime`.
// `functional/prefer-immutable-types` exempts Effect's own types by ANNOTATION
// TEXT, and a local alias is exactly the case
// that lever cannot see — the same disable `observability-runtime.ts` carries on
// its `ObsRuntime` alias, for the same reason.
export const createDomainRuntime = (
  app?: App,
  assets?: AssetStoreShape,
  skills?: AgentSkillsShape,
  host: DomainRuntimeHost = {}
): DomainRuntime => ManagedRuntime.make(domainLayerFor(app, assets, skills, host))

/**
 * Release a domain runtime's layer scope, absorbing — but never hiding — a
 * finalizer that fails.
 *
 * The release itself must not fail its caller. Both callers reach this at a
 * point where failing would be strictly worse than continuing: a stop must keep
 * draining and flush telemetry so the process can exit, and a render's teardown
 * runs after the HTML it produced is already on disk, so failing there would
 * discard a build that succeeded. That is why the rejection is absorbed.
 *
 * What it is NOT allowed to be is silent. Standing rule E6
 * — a swallowed failure is
 * logged with its cause and carries a written reason — and a scope finalizer is
 * precisely the kind of failure nothing else would ever report: the pg `LISTEN`
 * sockets, the cron registry and the database clients all release here, so a
 * connection that refuses to close would otherwise leave no trace at all in
 * either caller. The log is the trace; the two paragraphs above are the reason.
 *
 * Absorbing INSIDE the thunk rather than with `Effect.ignore` is what keeps the
 * `Effect.promise` honest: the promise genuinely cannot reject, so the marker
 * below is a fact rather than a claim about the callee.
 */
export const disposeDomainRuntime = (
  runtime: Pick<DomainRuntime, 'dispose'>
): Effect.Effect<void, never> =>
  // effect-promise: total -- the `.catch` below handles every rejection and returns, so the thunk cannot reject.
  Effect.promise(() =>
    runtime.dispose().catch((cause: unknown) => {
      logError('[server] the domain runtime did not release cleanly', cause)
    })
  )

/**
 * The Hono variable the resolved context travels in.
 *
 * A per-request variable rather than a parameter threaded through every route
 * setup function: `c` is the one vector every handler already has, and the
 * alternative is a new argument on some hundred signatures for a value that
 * never changes within a server. The runtime is still handed to route setup as
 * a PARAMETER — `createHonoApp` receives it and mounts the middleware below —
 * which is the same vector the Better Auth instance travels on.
 */
const DOMAIN_CONTEXT_VAR = 'sovriumDomainContext'

/** The one member of a request context the domain services are read through. */
export type DomainContextCarrier = { readonly get: (key: string) => unknown }

/**
 * A box around the context.
 *
 * `Hono`'s untyped `c.get` answers `any`, so reading it back needs an
 * assertion. Asserting a one-field interface of ours rather than an
 * Effect-owned `Context.Context<…>` keeps the assertion off Effect's types,
 * where casting is banned outright (`unsafeEffectTypeAssertion`).
 */
interface DomainContextBox {
  readonly context: DomainContext
}

/**
 * Publish the resolved services to every request of this Hono app.
 *
 * Returns a middleware rather than taking the app, so the caller mounts it in
 * the position it wants — first, ahead of every route.
 *
 * The box is allocated ONCE, when the middleware is built, not per request: the
 * services are constant for the life of the server, so every request is handed
 * the identical object. That is also what makes "nothing is rebuilt per request"
 * measurable rather than merely asserted — see `domain-runtime.test.ts`.
 *
 * A request an automation made to the app's own origin, in process, is the one
 * exception: its services also name the calling automation and run
 * (`InProcessCaller`, read off the mark on `env` alone), so every audit entry
 * written while answering it says it came by `automation`, and carry the
 * calling run's depths (`InProcessDepths`), so a record the request writes, and
 * a run it starts, count from where the calling chain stands.
 */
export const domainContextMiddleware = (context: DomainContext) => {
  const box: DomainContextBox = { context }
  return async (c: HonoContext, next: () => Promise<void>): Promise<void> => {
    const mark = selfDispatchMark(c.env)
    const calledBy = calledByOf(mark)
    const depths = depthsOf(mark)
    const withCaller =
      calledBy === undefined ? context : Context.add(context, InProcessCaller, calledBy)
    c.set(
      DOMAIN_CONTEXT_VAR,
      mark === undefined
        ? box
        : {
            context:
              depths === undefined ? withCaller : Context.add(withCaller, InProcessDepths, depths),
          }
    )
    return next()
  }
}

/**
 * Add this request's caller memory (the identity stamp's {@link CallerFactsMemo})
 * to the services published for it, so every program run on the request from
 * now on reads its caller's facts from what the stamp vouches for. A request
 * with no published services keeps none.
 */
export const publishCallerFacts = (c: HonoContext, facts: CallerFacts): void => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) return
  c.set(DOMAIN_CONTEXT_VAR, { context: Context.add(box.context, CallerFactsMemo, facts) })
}

/**
 * Read the services published for this request.
 *
 * EXPORTED so the read path itself can be exercised. `DOMAIN_CONTEXT_VAR` is
 * module-private and this codebase augments no `ContextVariableMap` (the only
 * mentions of it, in `route-setup/admin-route-guards.ts`, widen a `Hono` env
 * rather than declaring keys), so `c.get('sovriumDomainContext')` does not
 * typecheck anywhere. That is the intended shape: the key is an implementation
 * detail and this function is the contract.
 *
 * It reads one variable, so it asks only for the `get` that reads it: a Hono
 * `Context` qualifies, and so does a handler's structural slice of one.
 *
 * @throws When no server published them — a handler reached outside a booted
 *   server (a unit harness, the static build). Loud on purpose: the alternative
 *   is a missing-service defect thrown from somewhere inside the program, with
 *   nothing naming the actual mistake.
 */
export const requireDomainContext = (c: DomainContextCarrier): DomainContext => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) {
    throw new Error(
      'No domain services on this request. `createHonoApp` publishes them from the runtime `createServer` owns; a handler running outside a booted server cannot use `provideDomain`.'
    )
  }
  return withRequestWriteContext(c, box.context)
}

/**
 * The services with the request's write context added, when its write route
 * installed one (`presentation/api/middleware/mutation-id.ts`): the programs a
 * write starts, an automation run it answers before its end included, then
 * carry its mutation id and note what they wrote.
 */
const withRequestWriteContext = (
  c: DomainContextCarrier,
  context: DomainContext
): DomainContext => {
  const write = c.get(WRITE_CONTEXT_VARIABLE) as WriteContextShape | undefined
  return write === undefined ? context : Context.add(context, WriteContext, write)
}

/**
 * The services published for this request, or `undefined` when no guard chain
 * published any. For a handler whose program runs under a dispatcher of its own
 * (the MCP server's tool calls), so the services it hands down are THIS
 * request's: those of a request the app sent to itself carry the calling
 * automation and its depths, which the mount's own services never do.
 */
export const publishedDomainContext = (c: DomainContextCarrier): DomainContext | undefined => {
  const context = (c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined)?.context
  return context === undefined ? undefined : withRequestWriteContext(c, context)
}

/**
 * Discharge a program's domain requirements from THIS request's services.
 *
 * This is the whole migration recipe, and W3b..n route folders should copy it
 * rather than inventing a second shape:
 *
 * ```ts
 * // before — the folder's own effect-runner rebuilt its layers on every call
 * const result = await runRequestEffect(c, program.pipe(provideAnalyticsLive, Effect.result))
 *
 * // after — the services were built once, at boot
 * const result = await runRequestEffect(c, provideDomain(c, program).pipe(Effect.result))
 *
 * // fire-and-forget stays fire-and-forget; only what provides it changes
 * void Effect.runPromise(provideDomain(c, program).pipe(Effect.ignore))
 * ```
 *
 * A folder's `effect-runner.ts` is retired when its LAST caller moves, never
 * before — two runners are never collapsed into one, because the per-folder
 * narrowing is a documented convention rather than duplication.
 *
 * `Effect.provide` over a resolved {@link DomainContext} — NOT over a `Layer`.
 * That distinction is the performance claim: a `Layer` is a recipe and providing
 * one builds it, whereas a context is the built result, so nothing is
 * constructed here no matter how many requests arrive.
 *
 * The return type is `Exclude<R, DomainServices>` rather than a bare `never`
 * because TypeScript cannot prove `Exclude<R, DomainServices>` collapses while
 * `R` is still generic — at any real call site `R` is concrete and it resolves
 * to `never`. Stating the `Exclude` is what keeps the requirement channel
 * honest; asserting `never` here would be exactly the laundering cast the
 * `unsafeEffectTypeAssertion` gate exists to refuse.
 */
export const provideDomain = <A, E, R extends DomainServices>(
  c: HonoContext,
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, Exclude<R, DomainServices>> =>
  Effect.provide(program, requireDomainContext(c))

/**
 * Run a small domain program on THIS request's services and await it.
 *
 * The Promise-world adapter for handlers that are not themselves Effect-shaped:
 * a session guard, a middleware, a prefill helper. It is deliberately thinner
 * than `runRequestEffect` — no root span, no request log — because these are
 * sub-steps of a handler that already has both, not request boundaries of their
 * own. Reach for `runRequestEffect` when the program IS the request.
 *
 * It exists so a use-case can declare its `R` (standing rule E1) without every
 * caller having to become an `Effect.gen` in the same change. The rejection
 * behaviour is the caller's to choose: a program that must not throw pipes its
 * own `Effect.orElseSucceed` before it gets here, exactly as the use-cases that
 * used to swallow their own failures now do.
 *
 * The parameter names `DomainServices` in full rather than a generic
 * `R extends DomainServices`. `R` is covariant, so a program needing one
 * service still passes; and because the type is concrete,
 * `Exclude<DomainServices, DomainServices>` collapses to `never` here rather
 * than at the call site — which is what lets this run without the laundering
 * cast `provideDomain`'s own doc comment explains it must not make.
 */
export const runOnDomain = <A, E>(
  context: DomainContext,
  program: Effect.Effect<A, E, DomainServices>
): Promise<A> => Effect.runPromise(Effect.provide(program, context))

/**
 * {@link runOnDomain}, reading the context off a request.
 *
 * The request-path spelling, and the one nearly every caller wants: a handler
 * has `c`, not a `DomainContext`. Reach for `runOnDomain` only where there is
 * genuinely no request — a boot-time callback built inside `createHonoApp`,
 * for instance, which holds the context directly.
 */
export const runDomainPromise = <A, E>(
  c: DomainContextCarrier,
  program: Effect.Effect<A, E, DomainServices>
): Promise<A> => Effect.runPromise(Effect.provide(program, requireDomainContext(c)))
