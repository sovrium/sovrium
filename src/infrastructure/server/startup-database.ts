/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database half of startup: migrations, schema init, and the best-effort
 * post-schema maintenance that must never fail a boot.
 *
 * Split out of `server.ts` so the chain — and which of its steps are fatal
 * versus degradable — is readable without the listener and banner around it.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { withOwnTablesOnly } from '@/domain/models/app/tables/source-service'
import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { runSyncAgentUsers } from '@/infrastructure/auth/agent-user-sync'
import { seedMcpResourceServerClient } from '@/infrastructure/auth/better-auth/mcp-resource-server'
import { runOrgTeamSeeding } from '@/infrastructure/auth/better-auth/org-team-seeder'
import { runSeedAllConnectionDefinitions } from '@/infrastructure/connections/connection-definition-seeder'
import { countTokensEncryptedWithAnotherKey } from '@/infrastructure/connections/token-key-survey'
import { runAdminSearchIndexPurge } from '@/infrastructure/database/admin-search-index-purge'
import {
  filterRagKnowledgeByRole,
  runRagKnowledgeStartup,
} from '@/infrastructure/database/ai-knowledge-listener'
import { runAttachmentUrlBackfill } from '@/infrastructure/database/attachment-url-backfill'
import { prepareReadReplicas } from '@/infrastructure/database/drizzle/db-bun'
import { Database, DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { runLegacyRunScrub } from '@/infrastructure/database/legacy-run-scrub'
import { runLinkShadowSweep } from '@/infrastructure/database/link-shadow-sweep'
import { BootLedgerRepositoryLive } from '@/infrastructure/database/repositories/admin/boot-ledger-repository-live'
import { reconcileEngineDateColumns } from '@/infrastructure/database/schema/engine-date-column-reconciler'
import { initializeOwnSchema } from '@/infrastructure/database/schema/own-schema-initializer'
import { reconcileUserForeignKeys } from '@/infrastructure/database/schema/user-foreign-key-reconciler'
import { reconcileUserListColumns } from '@/infrastructure/database/schema/user-list-column-reconciler'
import { runStorageBucketBackfill } from '@/infrastructure/database/storage-bucket-backfill'
import { reconcileTimestamptzColumns } from '@/infrastructure/database/timestamptz-column-reconciler'
import { refuseBusyTimesAddressesAtBoot } from '@/infrastructure/forms/busy-times-address-check'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { captureBootLedgerEntry } from '@/infrastructure/server/boot-ledger-capture'
import { purgeStaleCalendarFeedAddresses } from '@/infrastructure/server/calendar-feed-purge'
import { databaseStartupLabel } from '@/infrastructure/server/startup-degradation-phases'
import { StartupMaintenanceError } from '@/infrastructure/server/startup-maintenance-error'
import { refuseUnassignedRecords } from '@/infrastructure/server/unassigned-records-check'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import type {
  DatabaseConnectionError,
  MigrationError,
} from '@/infrastructure/database/drizzle/migrate'
import type {
  AuthConfigRequiredForUserFields,
  SchemaInitializationError,
} from '@/infrastructure/database/schema/schema-initializer'
import type { StartupPhase } from '@/infrastructure/logging/startup-summary'

/**
 * The boot ⚠ for signing keys that were regenerated because the auth secret
 * changed.
 *
 * Regenerating is not free — every JWT already issued against the old key stops
 * verifying — so it is never done quietly. The alternative was worse: without
 * this, a changed auth secret leaves every signing request answering 500 with a
 * cause visible only in the server log.
 */
const jwksRekeyWarningPhases = (count: number): readonly StartupPhase[] =>
  count > 0
    ? [
        {
          label:
            `${count} JWT signing keys could not be read with the current auth secret ` +
            'and were regenerated — previously issued tokens are no longer valid',
          type: 'warning' as const,
        },
      ]
    : []

/**
 * The boot ⚠ for stored tokens written under a different encryption key.
 *
 * Warn, never refuse: the affected users have to re-authorize, but taking a whole
 * deployment down over a subset of them would be a far larger outage than the one
 * being reported. Silent is the only genuinely wrong answer.
 */
const foreignKeyIdWarningPhases = (count: number): readonly StartupPhase[] =>
  count > 0
    ? [
        {
          // The noun stays plural at every count. It reads slightly oddly at
          // one, and that is the deliberate trade: `stored connection tokens` is
          // the phrase both a connection keyid spec and its regression sibling
          // match on, and a count-dependent noun would make the warning
          // undetectable exactly when a single user is affected.
          label:
            `${count} stored connection tokens encrypted with a different key ` +
            '— affected users must reconnect',
          type: 'warning' as const,
        },
      ]
    : []

/**
 * Run the database startup chain (migrations → schema → best-effort post-schema
 * steps).
 *
 * SQLite is a real, zero-config database — migrations and schema init **always**
 * run, regardless of whether `DATABASE_URL` is set. When the resolved dialect is
 * `postgres` the flow is behaviourally identical to the historical Postgres
 * path. `runRagKnowledgeStartup` is still keyed off `databaseUrl` (the RAG
 * pipeline is Postgres-only and self-skips with an empty string on SQLite).
 */
export const runDatabaseStartup = (
  app: App,
  dialectConfig: DatabaseDialectConfig,
  options: {
    /**
     * This PROCESS renders and exits rather than starting the instance, so it
     * writes no boot-ledger row — `build`'s case, and its only caller. See
     * `ServerFactory.startDatabase`. The ledger step is the only step in THIS
     * chain that reads it; every other step below still runs.
     */
    readonly ephemeral?: boolean
    /**
     * The ids the author WROTE, as the decode returned them beside the config:
     * the schema step reads a table rename from these alone.
     */
    readonly authoredTableIds?: AuthoredTableIds
  } = {}
): Effect.Effect<
  readonly StartupPhase[],
  | AuthConfigRequiredForUserFields
  | SchemaInitializationError
  | DatabaseConnectionError
  | MigrationError
> => {
  // The engine's own database never holds a table whose rows live in an
  // outside database: every step below that creates, alters, seeds or sweeps
  // tables reads the app without them. The boot ledger hashes the whole config.
  const own = withOwnTablesOnly(app)
  const gate = refuseBusyTimesAddressesAtBoot(app, options)
  return Effect.andThen(gate, runMigrations(dialectConfig)).pipe(
    // Every read replica is probed once before the server listens, each within
    // 3 seconds; one that does not answer is left out until it does.
    // effect-promise: total -- `prepareReadReplicas` is @total: every probe catches its own failure.
    Effect.tap(() => Effect.promise(() => prepareReadReplicas())),
    // `ephemeral` (render and exit) builds the derived indexes here; a server, once it listens.
    // Once each record can name its organisation, one that names none stops the start.
    Effect.flatMap(() =>
      Effect.andThen(initializeOwnSchema(app, options), refuseUnassignedRecords(app, options)).pipe(
        Effect.provide(DatabaseUnownedLive)
      )
    ),
    // Unify declared `created-at` / `updated-at` / `deleted-at` columns on TIMESTAMPTZ, behind an
    // operator opt-in. NOT best-effort: when the operator has opted in and the `TimeZone`
    // preflight refuses, that abort IS the feature. With the gate off (the default) it emits no
    // DDL and only warns.
    //
    // It sits HERE and not inside `initializeSchema` for the same reason as the attachment-URL
    // repair below: that path is guarded by a checksum computed from `app.tables` alone, so an
    // operator upgrading the binary without editing their config never reaches it — exactly the
    // install whose columns drifted.
    Effect.flatMap(() => reconcileTimestamptzColumns(own)),
    // Put `ON DELETE SET NULL` on every `type: 'user'` foreign key that predates it, so an account
    // assigned on somebody else's record can be erased at all. Unlike the timestamptz step above
    // this one is NOT gated: on Postgres the swap is catalog-only, and on SQLite — the zero-config
    // default — a gate defaulting to off would leave most self-hosted installs unerasable.
    //
    // Same placement and same reason as its two neighbours: the checksum guarding
    // `executeMigrationSteps` is computed from `app.tables` alone, so an operator upgrading the
    // binary without editing their config never reaches it — exactly the install still carrying
    // the unerasable key.
    Effect.flatMap(() => reconcileUserForeignKeys(own)),
    // Turn a list `user` field an older binary stored as one account into a list column, and give
    // the record dates it built from a field of another type their default and stamp — same reason.
    Effect.flatMap(() =>
      Effect.andThen(reconcileUserListColumns(own), reconcileEngineDateColumns(own))
    ),
    // Record this boot in `system.boot_ledger` ([internal ref] amendment A6) — one row
    // per start whose app version or config hash differs from the row before
    // it, and NO row when neither did.
    //
    // It sits HERE, and the position is the whole reason the step is deterministic. `runMigrations`
    // has finished, so `__drizzle_migrations` is complete for this boot and the ledger's own table
    // exists; `initializeSchema` and the reconcilers have finished, so the app tables match the
    // configuration the row is about to claim. And it is PRE-BIND, so no request can read a ledger
    // the boot has not finished writing.
    //
    // Non-fatal like its best-effort neighbours — an observability row is not
    // worth an outage, and `captureBootLedgerEntry` absorbs its own failure
    // after logging the cause. But it keeps its ORDERING inside the fatal
    // chain rather than being appended after the seeders, because what it
    // records is the state the reconcilers just finished establishing.
    //
    // And it is the one step in this chain a render-and-exit command skips.
    // `sovrium build` emits a site and starts nothing, so it has no boot to
    // record. The static render pass boots no server either (`render-app.ts`),
    // so there is no render boot to exclude here — one that went through
    // `createServer` would write a row beside the real boot's, hashing a
    // token-substituted document nobody wrote.
    Effect.flatMap(() =>
      options.ephemeral === true
        ? Effect.void
        : Effect.provide(captureBootLedgerEntry(app, dialectConfig), BootLedgerRepositoryLive)
    ),
    // Best-effort post-schema seeders (each never blocks startup): seed
    // system.connections, sync agent users, seed orgs/teams. These stay
    // PRE-bind because auth and agent routes may consult their rows on the
    // very first request. The two heavyweight best-effort steps — the
    // attachment-URL backfill and RAG embedding startup — moved to
    // `runDeferredStartupMaintenance`, which `createServer` runs AFTER the
    // listener binds and BEFORE it announces readiness: both can take
    // seconds-to-minutes on large datasets, and the port is open throughout.
    //
    // Drop the derived admin global-search index so the next lazy rebuild
    // repopulates it under the CURRENT indexing rules. Narrowing
    // the indexer alone is prospective-only: `rebuildIndex` never deletes, so
    // rows it stops emitting — soft-deleted submissions, rows past the per-source
    // LIMIT, hard-deleted ones — would keep their old body forever.
    //
    // ORDERING IS LOAD-BEARING ON SQLITE and must stay after `runMigrations`,
    // which is where the FTS5 vtab + its content-sync triggers are created: the
    // SQLite index is external-content, so a content-row DELETE without the
    // `…_ad` trigger in place leaves the tokens in the inverted index. Invisible
    // on Postgres. It also has to stay PRE-BIND — after the listener opens, a
    // search request could rebuild and answer from residue first.
    // Once after the upgrade: scrub the automation runs recorded before runs
    // kept the records they read, which no later erasure could reach. PRE-bind
    // so no reader is shown a value the upgrade is about to empty, and BEFORE
    // the search purge so the rebuilt index never holds them.
    Effect.flatMap(() => Database),
    Effect.flatMap((database) =>
      Effect.andThen(
        // effect-promise: total -- `runLegacyRunScrub` wraps its whole body in a try/catch that logs; a failure leaves the markers for the next start.
        Effect.promise(() => runLegacyRunScrub(own, database)),
        // effect-promise: total -- `runAdminSearchIndexPurge` wraps its whole body in a try/catch that logs; that is what "never blocks startup" above means, and it is the callee's own guarantee rather than this call site's.
        Effect.promise(() => runAdminSearchIndexPurge(database))
      )
    ),
    Effect.flatMap(() =>
      // effect-promise: total -- `runSeedAllConnectionDefinitions` runs its program through `Effect.result` and logs a failure; it resolves either way.
      Effect.promise(() => runSeedAllConnectionDefinitions({ connections: app.connections }))
    ),
    Effect.flatMap(() => Database),
    Effect.flatMap((database) =>
      // effect-promise: total -- `runSyncAgentUsers` awaits `syncAgentUsers(...).catch(...)`, so a sync failure is logged inside and never rejects.
      Effect.promise(() => runSyncAgentUsers({ agents: app.agents, hasAuth: !!app.auth, database }))
    ),
    Effect.flatMap(() => Database),
    // effect-promise: total -- `runOrgTeamSeeding` wraps its whole body in a try/catch that logs.
    Effect.flatMap(({ client }) => Effect.promise(() => runOrgTeamSeeding(client, own))), // org + team seeding
    // Delete the calendar feed addresses of tables this config no longer
    // publishes. Best-effort (it logs and never fails the boot), and skipped by
    // a render-and-exit command, which applies no config to a running instance.
    Effect.flatMap(() =>
      options.ephemeral === true ? Effect.void : purgeStaleCalendarFeedAddresses(own)
    ),
    // Seed the MCP resource server's own confidential OAuth client and link it
    // to the MCP protected resource. It only ever authenticates the server to
    // its own introspection endpoint, so it is derived from the root secret
    // rather than configured, and it is skipped unless the app has auth and
    // MCP serves its tools over HTTP. PRE-bind: the first MCP request introspects.
    //
    // The mount's own question, so every spelling it reads as on seeds the
    // client; a value that does not decode answers `false` and is left to the
    // MCP validation step's own actionable message.
    Effect.flatMap(() => Effect.all({ database: Database, env: ProcessEnv })),
    Effect.flatMap(({ database: { client }, env }) =>
      // effect-promise: total -- the trailing `.catch` logs and absorbs every rejection; MCP client seeding is skipped entirely unless both auth and MCP are on, and a failure must not take the boot with it.
      Effect.promise(() =>
        seedMcpResourceServerClient({
          hasAuth: !!app.auth,
          mcpEnabled: mcpHttpToolsMountedIn(env),
          client,
        }).catch((cause: unknown) => logError('[server] MCP resource client seeding failed', cause))
      )
    ),
    // Two surveys of key material the current secrets may no longer be able to
    // read. Both run AFTER migrations and schema init, so the tables they touch
    // are guaranteed to exist, and both run at boot rather than on first use: an
    // operator whose key changed needs to hear it once, in the place they are
    // already looking, not one failed request at a time.
    //
    // They resolve opposite ways on purpose. Connection tokens are user data, so
    // the survey counts and warns and changes nothing. JWKS rows are derived key
    // material, so they are regenerated — see `rekeyUnreadableJwks`.
    Effect.flatMap(() => Database),
    Effect.flatMap(({ client }) =>
      Effect.tryPromise({
        try: async () => ({
          foreignKeyIdCount: await countTokensEncryptedWithAnotherKey(client),
          // JWKS rows only exist for an app that configured auth, so an app
          // without one has nothing to rekey and must not load `better-auth/crypto`
          // to discover that. `jwksRekeyWarningPhases(0)` emits no phase, so the
          // banner is byte-identical to the pre-lazy behaviour.
          rekeyedJwksCount: app.auth
            ? await import('@/infrastructure/auth/better-auth/server-runtime').then((runtime) =>
                runtime.rekeyUnreadableJwks(client)
              )
            : 0,
        }),
        catch: (cause) => new StartupMaintenanceError(cause),
      }).pipe(
        // A BANNER survey, not a migration: it counts key material the current
        // secrets can no longer read. Neither the dynamic import nor the rekey
        // carried a `catch`, so a failure here was a defect that took down a
        // boot which had already migrated the database successfully — a
        // diagnostic step failing the thing it was diagnosing.
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            logWarning(`[server] key-material survey skipped: ${String(cause)}`)
          })
        ),
        // effect-swallow: see the tap above. The survey only ever ADDS warning
        // lines to the startup banner; zero counts mean "nothing to report",
        // which is also what an operator sees on a healthy install.
        Effect.orElseSucceed(() => ({ foreignKeyIdCount: 0, rekeyedJwksCount: 0 }))
      )
    ),
    Effect.map(({ foreignKeyIdCount, rekeyedJwksCount }): readonly StartupPhase[] => [
      ...foreignKeyIdWarningPhases(foreignKeyIdCount),
      ...jwksRekeyWarningPhases(rekeyedJwksCount),
      { label: databaseStartupLabel(dialectConfig), type: 'success' as const },
    ]),
    // The boot reads the database before the server runtime that owns the
    // client exists, so its repositories run over the unowned database.
    Effect.provide(DatabaseUnownedLive)
  )
}

/**
 * Deferred best-effort startup maintenance, run by `createServer` AFTER the
 * listener binds but BEFORE the startup banner announces readiness:
 *
 * - Attachment-URL backfill: repairs `default`-bound attachment URLs
 *   accumulated before an upgrade. Table scans — seconds on large datasets.
 * - RAG embedding startup (an AI RAG cross spec filtering preserved): embeds
 *   agent knowledge tables and installs change listeners. Network-bound
 *   against the AI provider — the slowest boot step by far when agents exist.
 *
 * Both remain best-effort — a failure here is logged and never fails the boot
 * — but they are AWAITED rather than forked. Moving them off the boot path
 * entirely was tried and reverted: the startup banner then announced a
 * readiness the process had not reached, and a caller that boots and
 * immediately reads a backfilled attachment URL or queries embedded knowledge
 * observed a half-finished boot. Keeping them here still recovers most of the
 * win, because the listener is already bound when they run.
 *
 * The two backfills run over the `Database` the caller provides: the server's
 * own runtime for a server, the unowned database for a build that starts none.
 */
export const runDeferredStartupMaintenance = (app: App): Effect.Effect<void, never, Database> =>
  runOwnTableMaintenance(withOwnTablesOnly(app))

/** {@link runDeferredStartupMaintenance} over the tables the engine's own database holds. */
const runOwnTableMaintenance = (app: App): Effect.Effect<void, never, Database> =>
  // Each step is `tryPromise` rather than `promise`: the trailing `catchCause`
  // absorbs the outcome either way, but a DEFECT skips the remaining steps of
  // this chain while a typed failure is what the chain is written to expect.
  Effect.flatMap(Database, (database) =>
    Effect.tryPromise({
      try: () => runAttachmentUrlBackfill(database, app),
      catch: (cause) => new StartupMaintenanceError(cause),
    }).pipe(
      // AFTER the URL repair: that pass rewrites the stored `url` onto the bucket
      // the column declares, and this one reads those URLs to attribute objects.
      // Running it first would attribute them to the stale bucket.
      Effect.flatMap(() =>
        Effect.tryPromise({
          try: () => runStorageBucketBackfill(database, app),
          catch: (cause) => new StartupMaintenanceError(cause),
        })
      ),
      Effect.flatMap(() =>
        Effect.tryPromise({
          try: () => runRagKnowledgeStartup(database, filterRagKnowledgeByRole(app)),
          catch: (cause) => new StartupMaintenanceError(cause),
        })
      ),
      // Reconcile runtime-minted links against the slugs `app.links[]` now
      // declares. Deferred rather than a migration step because the checksum fast
      // path skips migrations entirely, which would mean skipping the sweep on
      // exactly the boot where the config changed.
      Effect.flatMap(() =>
        Effect.tryPromise({
          try: () => runLinkShadowSweep(app),
          catch: (cause) => new StartupMaintenanceError(cause),
        })
      ),
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.sync(() => logError('[server] deferred startup maintenance failed', cause))
      )
    )
  )
