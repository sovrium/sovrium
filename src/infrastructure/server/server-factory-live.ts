/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerFactory } from '@/application/ports/services/server-factory'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { publishServerBootInstant } from '@/infrastructure/process/server-boot-instant'
import { getSovriumVersion } from '@/infrastructure/process/version'
import { holdDegradedListener } from '@/infrastructure/server/degraded-listener'
import { createRenderApp } from '@/infrastructure/server/render-app'
import {
  runDatabaseStartup,
  runDeferredStartupMaintenance,
} from '@/infrastructure/server/startup-database'
import { activateTelemetry } from '@/infrastructure/telemetry/telemetry-sink'
import { createServer } from './server'

/**
 * Live implementation of ServerFactory using Bun.serve
 *
 * This Layer provides the production server creation logic,
 * wrapping the infrastructure createServer function in an
 * Effect Context service.
 *
 * The implementation uses Layer.effect because createServer
 * returns an Effect (async operations with error handling).
 *
 * @example
 * ```typescript
 * // Provide ServerFactoryLive to use cases
 * const program = startServer(appConfig).pipe(
 *   Effect.provide(ServerFactoryLive)
 * )
 * ```
 */
export const ServerFactoryLive = Layer.effect(
  ServerFactory,
  Effect.sync(() => ({
    // The chain itself is unchanged and unwrapped — this adapter only gives the
    // application a way to ask for it once, and returns what it produced in the
    // shape the port declares. `phases` is the infrastructure array verbatim;
    // `StartupPhaseRow` is a narrower view of the same objects, not a copy.
    startDatabase: (app, options) =>
      Effect.flatMap(ProcessEnv, (env) =>
        runDatabaseStartup(app, parseDatabaseDialectConfig(env), {
          ephemeral: options?.ephemeral ?? false,
          authoredTableIds: options?.authoredTableIds,
        })
      ).pipe(Effect.map((phases) => ({ phases }))),
    // A build starts no server and owns no runtime: the unowned database forwards to the client.
    runDeferredMaintenance: (app) =>
      runDeferredStartupMaintenance(app).pipe(Effect.provide(DatabaseUnownedLive)),
    hold: (config) => holdDegradedListener(config),
    activateTelemetry: (appName) =>
      // effect-promise: total -- `getSovriumVersion` wraps its `package.json` read in a try/catch and falls back to the build-time define, so it always resolves a string.
      Effect.promise(() => getSovriumVersion()).pipe(
        Effect.flatMap((version) => Effect.sync(() => activateTelemetry({ appName, version })))
      ),
    publishBootInstant: Effect.sync(() => publishServerBootInstant()),
    // No socket, no banner, neither boot chain — see `createRenderApp`. The
    // config arrives already narrowed to what a render reads, so this adapter
    // forwards it rather than having anything to strip out.
    buildRenderApp: (config) => createRenderApp(config),
    create: (config) =>
      createServer({
        app: config.app,
        port: config.port,
        hostname: config.hostname,
        publicDir: config.publicDir,
        ...(config.publicDirOptOut === true ? { publicDirOptOut: true } : {}),
        silent: config.silent,
        reload: config.reload,
        deferBanner: config.deferBanner,
        ...(config.carriedState === undefined ? {} : { carriedState: config.carriedState }),
        databaseStartup: config.databaseStartup,
        configHash: config.configHash,
        configPath: config.configPath,
        renderPage: config.renderPage,
        renderNotFoundPage: config.renderNotFoundPage,
        renderErrorPage: config.renderErrorPage,
        ...(config.renderRssFeed !== undefined ? { renderRssFeed: config.renderRssFeed } : {}),
        ...(config.fetchSitemapRecords !== undefined
          ? { fetchSitemapRecords: config.fetchSitemapRecords }
          : {}),
        ...(config.bootstrapToken !== undefined ? { bootstrapToken: config.bootstrapToken } : {}),
      }),
  }))
)
