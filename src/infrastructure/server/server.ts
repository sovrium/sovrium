/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server entry point: build the app, bind the socket, report, and expose
 * a stop handle.
 *
 * Everything that has a life of its own lives beside this file —
 * `compose-hono-app` assembles the Hono application, `build-domain-app` builds
 * the runtime it answers requests on, `bun-listener` owns the socket, and
 * `startup-database` / `startup-phase-report` own the boot chain and its
 * banner. What is left is the SEQUENCE those pieces run in, which is the one
 * thing that has no smaller home.
 *
 * That sequence has a shorter sibling: `render-app.ts` runs its first half —
 * validations, CSS, runtime, app — and stops where the bind would be, because
 * producing HTML through `app.fetch` needs everything a server has except the
 * server.
 */

import { Context, Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { ServerEnv } from '@/application/ports/services/server-env'
import { printableQrOrigin } from '@/domain/models/app/links/qr-origin-service'
import {
  isStrictPortBoot,
  resolveBindHost,
  resolveListenUnix,
  retiredHostnameNotice,
} from '@/domain/models/process-env/server-lifecycle'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { reconcileDerivedIndexesInBackground } from '@/infrastructure/database/schema/derived-index-reconciler-live'
import { logInfo, logWarning } from '@/infrastructure/logging/logger'
import { registerReleaseCheck } from '@/infrastructure/scheduling/register-release-check'
import {
  warnOffSocialProviders,
  warnOffSsoProviders,
  warnWalletWithoutBaseUrl,
} from '@/infrastructure/server/auth-start-warnings'
import {
  boundUntilBooted,
  buildDomainRuntimeAndApp,
  buildHonoAppFromConfig,
  heldUntilBooted,
} from '@/infrastructure/server/build-domain-app'
import {
  parsePort,
  reloadBunServer,
  selfRequestHandlerFor,
  startBunServer,
} from '@/infrastructure/server/bun-listener'
import { captureConfigApply } from '@/infrastructure/server/config-apply-capture'
import { countRunningAutomations } from '@/infrastructure/server/idle-exit'
import { registerLockFileCleanup } from '@/infrastructure/server/lock-file-cleanup'
import { registerPostBindSchedulers } from '@/infrastructure/server/register-post-bind-schedulers'
import { resolveMaxRequestBodySize } from '@/infrastructure/server/request-body-ceiling'
import { servicesOfNobody } from '@/infrastructure/server/request-services'
import { installSelfRequestHandler } from '@/infrastructure/server/self-request-handler'
import { publishBoundOrigin } from '@/infrastructure/server/server-origin-live'
import { createServerReload } from '@/infrastructure/server/server-reload'
import { writeSidecarFiles } from '@/infrastructure/server/server-sidecar-files'
import { ServerState, ServerStateCarrier } from '@/infrastructure/server/server-state'
import { createServerStops } from '@/infrastructure/server/server-stops'
import { runDeferredStartupMaintenance } from '@/infrastructure/server/startup-database'
import { buildStartupPhases } from '@/infrastructure/server/startup-degradation-phases'
import { announceStartup, collectAllPhases } from '@/infrastructure/server/startup-phase-report'
import { ownRunCloser } from '@/infrastructure/server/stop-options'
import { removeSocketFile, startUnixServer } from '@/infrastructure/server/unix-listener'
import {
  operatorRunnableApp,
  validateAppOperatorEnv,
} from '@/infrastructure/server/validate-app-operator-env'
import { validateOperatorEnv } from '@/infrastructure/server/validate-operator-env'
import type { ServerInstance } from '@/application/ports/services/server-instance'
import type { CSSCompilationError } from '@/domain/errors/css-compilation-error'
import type { ServerCreationError } from '@/domain/errors/server-creation-error'
import type { TransformPresetError } from '@/domain/errors/transform-preset-error'
import type { App } from '@/domain/models/app'
import type {
  AuthConfigRequiredForUserFields,
  SchemaInitializationError,
} from '@/infrastructure/database/schema/schema-initializer'
import type { ServerListener } from '@/infrastructure/process/developer-server'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { ServerConfig } from '@/infrastructure/server/server-config'
import type { Hono } from 'hono'

// Re-exported so importers that name this module still resolve.
export type { ServerConfig } from '@/infrastructure/server/server-config'

/**
 * Bind the listener: the Unix socket `SOVRIUM_LISTEN_UNIX` names, or a TCP port
 * (`PORT`, else 3000; strict per `isStrictPortBoot`). `url` is what the banner
 * prints; `origin` is what background programs mint links from, which a
 * socket does not have — `BASE_URL` is the one to set there. Once bound, the
 * listener's handler is installed for the server's in-process requests.
 */
const bindListener = (
  domain: { readonly honoApp: Readonly<Hono>; readonly context: DomainContext },
  config: ServerConfig,
  hostname: string
) =>
  Effect.gen(function* () {
    const { honoApp } = domain
    const env = yield* ProcessEnv
    const maxRequestBodySize = resolveMaxRequestBodySize(config.app)
    const socketPath = resolveListenUnix(env)
    const bound =
      socketPath !== undefined
        ? {
            server: yield* startUnixServer(honoApp, socketPath, maxRequestBodySize),
            url: `unix:${socketPath}`,
            origin: 'http://localhost',
            socketPath,
          }
        : yield* bindTcp(honoApp, { port: config.port, hostname, env, maxRequestBodySize })
    // The handler this listener serves also answers the requests the app makes
    // to its own origin, in process: installed in THIS server's slot, emptied
    // when its runtime is released (`server-state.ts`).
    const { selfRequest } = Context.get(domain.context, ServerState)
    installSelfRequestHandler(selfRequest, selfRequestHandlerFor(honoApp, maxRequestBodySize))
    return { ...bound, selfRequest }
  })

/** Bind a TCP port (`PORT`, else 3000; strict per `isStrictPortBoot`). */
const bindTcp = (
  honoApp: Readonly<Hono>,
  bind: {
    readonly port: number | undefined
    readonly hostname: string
    readonly env: ProcessEnvShape
    readonly maxRequestBodySize: number
  }
) =>
  Effect.gen(function* () {
    const { hostname, env, maxRequestBodySize } = bind
    const port = bind.port ?? parsePort((yield* ServerEnv).port) ?? 3000
    const strict = isStrictPortBoot(env)
    const server = yield* startBunServer(honoApp, { port, hostname, strict }, maxRequestBodySize)
    const url = `http://${hostname}:${server.port}`
    return { server, url, origin: url, socketPath: undefined }
  })

/**
 * Warn once at boot when a printed QR code would have no address: no
 * `BASE_URL`, and a server listening on every address. Forms and short links
 * then draw no code (`qrCodeOrigin`), since nobody reaches `0.0.0.0`.
 */
const warnWhenQrCodesHaveNoOrigin = (
  config: ServerConfig,
  baseUrl: string | undefined,
  origin: string
): void => {
  if (config.silent || config.reload || baseUrl !== undefined) return
  if (printableQrOrigin(origin) !== undefined) return
  logWarning(
    '[qr] BASE_URL is not set and the server listens on every address, so forms and short links draw no QR code. Set BASE_URL to the address people reach.'
  )
}

/** Publish the origin the server bound, and say once when it leaves a QR code no address. */
const publishOrigin = (config: ServerConfig, baseUrl: string | undefined, origin: string): void => {
  publishBoundOrigin(origin)
  warnWhenQrCodesHaveNoOrigin(config, baseUrl, origin)
}

/**
 * The interface this server binds: the caller's `hostname`, else
 * `SOVRIUM_BIND_HOST`, else `localhost`. An address left in `HOSTNAME`, no
 * longer read, is named once per boot as the `SOVRIUM_BIND_HOST` to set, since
 * a `--watch` reload re-enters here with nothing new to say.
 */
const resolveServerHostname = (config: ServerConfig, env: ProcessEnvShape): string => {
  if (config.hostname !== undefined) return config.hostname
  const bind = resolveBindHost(env)
  if (bind.retiredHostname !== undefined && !config.reload)
    logWarning(retiredHostnameNotice(bind.retiredHostname))
  return bind.host
}

/**
 * The listener this server binds, resolved once: handed to the app it builds
 * (wallet sign-in without `BASE_URL` judges this server by it), and the start
 * line that says what that means for wallet sign-in.
 */
const resolvedListener = (
  config: ServerConfig,
  env: ProcessEnvShape,
  baseUrl: string | undefined
): { readonly hostname: string; readonly listener: ServerListener } => {
  const hostname = resolveServerHostname(config, env)
  const listener: ServerListener = { bindHost: hostname, listenUnix: resolveListenUnix(env) }
  warnWalletWithoutBaseUrl(config, baseUrl, listener)
  return { hostname, listener }
}

/**
 * The post-bind arm-ups, then the configuration this process now runs,
 * recorded once its automations are registered: one this database had not
 * recorded before queues its `config-applied` runs in the same transaction, a
 * restart on a recorded one queues nothing. The record is awaited, the runs
 * are not: they start on the server's runtime, so the banner never waits on an
 * automation, and the apply never fails the boot. A queued run a stop left
 * behind starts here too. A server taking over another's state is a `--watch`
 * restart, which is a reload (`reload` alone is not: it only silences the banner).
 */
const armUpAndRecordApply = (config: ServerConfig, configPath: string) =>
  registerPostBindSchedulers(config.app).pipe(
    Effect.andThen(
      captureConfigApply(config.app, {
        source: config.carriedState === undefined ? 'start' : 'reload',
        configPath,
      })
    )
  )

/**
 * Creates and starts a Bun server with Hono
 *
 * Collects startup phases and renders a clean summary at the end.
 *
 * @param config - Server configuration with app data and optional port/hostname
 * @returns Effect that yields ServerInstance or ServerCreationError
 */
// Used by `server-factory-live.ts`.
export const createServer = (loaded: ServerConfig) =>
  // The app as the server runs it: the operator's switches applied, and row
  // rules carrying the roles they exempt.
  startServer({
    ...loaded,
    app: operatorRunnableApp(loaded.app, process.env),
  })

const startServer = (
  config: ServerConfig
): Effect.Effect<
  ServerInstance,
  | ServerCreationError
  | CSSCompilationError
  | AuthConfigRequiredForUserFields
  | SchemaInitializationError
  | TransformPresetError
  | Error
> =>
  Effect.gen(function* () {
    const startTime = Date.now()
    const env = yield* ProcessEnv
    const { baseUrl } = yield* ServerEnv
    // Boot-time operator-environment validation, before anything is built or
    // bound: a malformed value refuses the boot. Shared with the render path so
    // the two agree on which levers are checked (`validate-operator-env.ts`).
    yield* validateOperatorEnv.pipe(
      Effect.tap(() => Effect.sync(() => warnOffSsoProviders(config, env))),
      Effect.tap(() => Effect.sync(() => warnOffSocialProviders(config, env))),
      Effect.andThen(validateAppOperatorEnv(config.app))
    )
    const { hostname, listener } = resolvedListener(config, env, baseUrl)
    const { configHash = '', configPath = '' } = config

    // Initialize infrastructure and collect phases (incl. the static-asset
    // directory line via collectPublicDirPhases, silent on the silent-skip
    // mount path).
    const { infraPhases, cssLabel } = yield* collectAllPhases(config)

    // THE DOMAIN RUNTIME, owned by this server instance alone, plus the Hono app
    // built from its services. Never a module-level singleton: ./domain-runtime
    // says why `serverMode: 'inprocess'` makes that a correctness requirement.
    // Held by the boot's scope with the listener: from here ANY failed step, the
    // bind included, closes the listener, ends this boot's desktop sessions and
    // releases the runtime, in that order.
    const domain = yield* heldUntilBooted(buildDomainRuntimeAndApp({ ...config, listener }))

    const { server, url, origin, socketPath, selfRequest } = yield* boundUntilBooted(
      bindListener(domain, config, hostname)
    )
    const ctx = domain.context
    // What no request starts (timers, maintenance) begins reaching no organisation's records.
    const nobody = servicesOfNobody(ctx, config.app)
    // The app this server serves now: a `--watch` swap replaces it, and the stop reads it.
    const served = new Map<'app', App>([['app', config.app]])

    // Publish the origin the socket ACTUALLY bound to, before any armed-up
    // scheduler can mint a URL. `server.port` is not `port`: the bind retries
    // on EADDRINUSE with an OS-assigned port, and the E2E harness asks for
    // `PORT=0` on purpose — so `PORT` is the request and this is the result.
    // A background program has no request to read a `Host` header from, so
    // this is the only place it can learn where it lives.
    publishOrigin(config, baseUrl, origin)

    // The server answers now: on PostgreSQL the derived indexes are built from
    // here, in the background, and stopped with the server. Never awaited.
    yield* Effect.provide(reconcileDerivedIndexesInBackground(config.app), nobody)

    // Post-bind arm-ups (crons, agent schedules, sweeps, retention), all on the
    // ONE scheduler the domain runtime carries — see register-post-bind-schedulers.ts —
    // then the apply of the configuration this process now runs.
    yield* Effect.provide(armUpAndRecordApply(config, configPath), nobody)

    // AWAITED, not forked. The port is already bound above, so a health check
    // sees the process live while this runs. What must NOT move ahead of it is
    // the startup banner: the `listening on` line is the LAST line of boot and is
    // exactly what operators and `waitForServerPort` (specs/fixtures/server.ts)
    // treat as "boot complete". Forking this made the banner print while the
    // attachment-URL backfill and RAG embedding were still running, so a
    // caller that boots a server and immediately asserts on backfilled URLs or
    // embedded knowledge raced a half-finished boot. Correctness outranks the
    // extra seconds.
    yield* Effect.provide(runDeferredStartupMaintenance(config.app), nobody)

    const durationMs = Date.now() - startTime

    // Collect all phases immutably (see buildStartupPhases for ordering).
    const phases = buildStartupPhases({
      app: config.app,
      infraPhases,
      cssLabel,
      durationMs,
      bindHost: hostname,
      env,
    })

    const startupReport = config.silent
      ? undefined
      : yield* Effect.gen(function* () {
          yield* writeSidecarFiles(
            { port: server.port, socketPath, host: hostname },
            configHash,
            configPath,
            config.reload === true
          )
          registerLockFileCleanup()
          // Printed, skipped on a `--watch` reload, or handed back to `sovrium dev`.
          const report = yield* announceStartup(config, { phases, url, durationMs })
          // Structured lifecycle record (complements the human startup banner).
          // Kept on reloads: `waitForServerPort` parses it, and a reloaded server
          // is a bound listener like any other.
          logInfo(`[server] listening on ${url}`)
          // Last, so its notice follows the banner. In the background: never awaited.
          yield* Effect.provide(registerReleaseCheck(config.app), ctx)
          return report
        })

    return {
      server,
      url,
      // A clean stop also removes the socket file a socket-bound listener made.
      ...createServerStops(server, domain.runtime, {
        closeOwnRuns: ownRunCloser(served, ctx),
        desktopSessions: domain.desktopSessions,
        afterStop: Effect.sync(() => socketPath && removeSocketFile(socketPath)),
      }),
      app: domain.honoApp,
      // The in-place `--watch` swap, bound to THIS listener and to the port it
      // actually bound to. A reload therefore cannot drift onto another port —
      // the failure a stop-then-rebind cycle has to guard against with a
      // port-release probe simply cannot arise here.
      reload: createServerReload({
        server,
        // The SAME domain services survive the swap: `auth`, the one thing
        // `createAppLayer` reads off the config, is in `RESTART_KEYS`
        // (`classify-config-change.ts`), so a save that could invalidate them
        // forces a full restart instead. Rebuilding here would strand whatever
        // the superseded context still holds.
        buildHonoApp: (nextApp, nextHash) =>
          buildHonoAppFromConfig({ ...config, app: nextApp, configHash: nextHash }, domain.context),
        swapHandler: (nextHonoApp, nextApp) => {
          served.set('app', nextApp)
          const maxRequestBodySize = resolveMaxRequestBodySize(nextApp)
          reloadBunServer(server, nextHonoApp, hostname, maxRequestBodySize)
          installSelfRequestHandler(
            selfRequest,
            selfRequestHandlerFor(nextHonoApp, maxRequestBodySize)
          )
        },
        database: Context.get(domain.context, Database),
        // A swap applies a configuration too, recorded as a reload; one that
        // changed what the app reads starts a fresh index reconciliation.
        onApplied: (nextApp) =>
          Effect.provide(
            captureConfigApply(nextApp, { source: 'reload', configPath }).pipe(
              Effect.andThen(reconcileDerivedIndexesInBackground(nextApp))
            ),
            servicesOfNobody(domain.context, nextApp)
          ),
        configPath,
        silent: config.silent === true,
      }),
      countRunningAutomations: () =>
        countRunningAutomations(Context.get(domain.context, Database).client),
      // Handed to the server a `--watch` restart boots in this one's place.
      carriedState: new ServerStateCarrier(Context.get(domain.context, ServerState)),
      ...(startupReport === undefined ? {} : { startupReport }),
    }
  }).pipe(Effect.scoped)
