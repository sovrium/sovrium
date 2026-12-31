/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Build the domain runtime and the Hono app that runs on it.
 *
 * Everything a request needs to be answered and NOTHING about how a request
 * arrives — no port, no socket, no banner. It lives beside `server.ts` rather
 * than inside it because there are two callers with different endings:
 * `createServer` goes on to bind a listener, and `render-app.ts` goes on to
 * render through `app.fetch` and never binds at all.
 */

import { Context, Effect, Exit } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { mintFirstAccountToken } from '@/application/use-cases/auth/bootstrap-token'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { ServerCreationError } from '@/domain/errors/server-creation-error'
import { loadAgentSkills } from '@/infrastructure/ai/skills/agent-skills-live'
import {
  assetProjectDir,
  assetTemplateIssues,
  loadPrivateAssets,
} from '@/infrastructure/assets/private-assets'
import { readPublicFileText } from '@/infrastructure/assets/public-file'
import { sharedPublicLayers } from '@/infrastructure/config/shared-folders'
import { TableSourceStartRefusal } from '@/infrastructure/connections/sql-source/table-source-live'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { formatRuntimeError } from '@/infrastructure/logging/format-runtime-error'
import { logError } from '@/infrastructure/logging/logger'
import { createHonoApp, type ResolvedAppAuth } from '@/infrastructure/server/compose-hono-app'
import { desktopSessionsAtBoot } from '@/infrastructure/server/desktop-session-serving'
import { createDomainRuntime, disposeDomainRuntime } from '@/infrastructure/server/domain-runtime'
import { stateCarriedBy, type ServerStateShape } from '@/infrastructure/server/server-state'
import type { DesktopSessionsRelease } from '@/infrastructure/computer/computer-desktop-sessions'
import type { DomainContext, DomainRuntime } from '@/infrastructure/server/domain-runtime'
import type { ServerConfig } from '@/infrastructure/server/server-config'
import type { Hono } from 'hono'

/**
 * Build the Hono application from a ServerConfig. Pure construction — no
 * network binding. Async because `createHonoApp` realpath()s the static-assets
 * root once at mount time (symlink-escape hardening — see setupPublicDirRoute).
 */
/**
 * The `public/` folders of the folders the config lists, served after the
 * app's own. The boot refuses a collision first (`buildDomainRuntimeAndApp`);
 * a `--watch` reload that introduces one keeps serving the app's own files
 * and logs why the shared ones are not mounted.
 */
const sharedPublicDirectoriesOf = (config: ServerConfig): Promise<readonly string[]> =>
  config.configPath === undefined || config.publicDirOptOut === true
    ? Promise.resolve([])
    : sharedPublicLayers(config.configPath, config.app.sharedFolders).then(
        (layers) => layers.map((layer) => layer.directory),
        (cause: unknown) => {
          logError('[assets] shared public folders not mounted', cause)
          return []
        }
      )

export const buildHonoAppFromConfig = async (
  config: ServerConfig,
  domainContext: DomainContext,
  onAuthResolved?: (auth: ResolvedAppAuth) => void
): Promise<Readonly<Hono>> =>
  createHonoApp({
    ...(onAuthResolved === undefined ? {} : { onAuthResolved }),
    app: config.app,
    publicDir: config.publicDir,
    sharedPublicDirs: await sharedPublicDirectoriesOf(config),
    configHash: config.configHash ?? '',
    domainContext,
    ...(config.staticRender === true ? { staticRender: true } : {}),
    ...(config.listener === undefined ? {} : { listener: config.listener }),
    renderPage: (app, path, requestContext) =>
      config.renderPage(app, path, {
        ...requestContext,
        readPublicFile: (file) => readPublicFileText(config.publicDir, file),
      }),
    renderNotFoundPage: config.renderNotFoundPage,
    renderErrorPage: config.renderErrorPage,
    ...(config.renderRssFeed !== undefined ? { renderRssFeed: config.renderRssFeed } : {}),
    ...(config.fetchSitemapRecords !== undefined
      ? { fetchSitemapRecords: config.fetchSitemapRecords }
      : {}),
  })

/**
 * The skills the app's agents list, indexed once and checked before anything
 * else is built: a listed directory with no `SKILL.md`, one that leaves the
 * project, or a frontmatter without a `name` or `description` refuses the boot,
 * naming each file. Paths resolve against the config's directory, or the
 * working directory when the config is inline — the same anchor as the assets.
 */
const loadAgentSkillsOrRefuse = (config: ServerConfig) =>
  Effect.gen(function* () {
    const outcome = yield* Effect.tryPromise({
      try: () => loadAgentSkills(config.app.agents, assetProjectDir(config.configPath)),
      catch: (cause: unknown) =>
        new ServerCreationError(
          `Sovrium could not read its agent skills: ${formatRuntimeError(cause)}`
        ),
    })
    if (!outcome.ok) {
      return yield* Effect.fail(
        new ServerCreationError(
          `Sovrium could not load its agent skills:\n  ${outcome.issues.join('\n  ')}`
        )
      )
    }
    return outcome.store
  })

/**
 * Build this server's domain runtime, resolve its services, and build the Hono
 * app from them — everything that must exist before the socket binds.
 *
 * Three steps, deliberately taken together, and the middle one deliberately
 * taken HERE rather than lazily on the first request:
 *
 *  - `ManagedRuntime.make` is lazy, so on its own it builds nothing.
 *  - `context()` builds the layer once and caches it. `ManagedRuntime` caches a
 *    FAILED build too, so a runtime first built on a request would be poisoned
 *    for the life of the process by one transient outage. Building at boot keeps
 *    the existing contract instead: a storage backend that will not open refuses
 *    the boot, with the diagnosis shipped specs assert on.
 *
 * A build failure is reported as `ServerCreationError`, which `createServer`
 * ALREADY declares. Reusing it rather than minting a class is the honest call:
 * this is a failure of `createServer` to create a server, which is precisely
 * what that error means, and a second tag would give callers two arms they would
 * handle identically. It is never a global `Error`, which Effect Diagnostics
 * rightly refuses — an untagged failure is one no `catchTag`
 * can ever name.
 *
 * The cause is rendered through `formatRuntimeError` rather than `String(cause)`.
 * The realistic failure here is a tagged error whose whole payload is a `cause`
 * field — `StorageError` from a storage backend that will not open — and those
 * stringify to nothing useful, so the operator would have been handed a sentence
 * with `[object Object]` where the diagnosis should be.
 */
/** The state of the server a `--watch` restart replaces, when this boot is one. */
const carriedStateOf = (config: ServerConfig): { readonly carriedState?: ServerStateShape } => {
  const carriedState = stateCarriedBy(config.carriedState)
  return carriedState === undefined ? {} : { carriedState }
}

export const buildDomainRuntimeAndApp = (
  config: ServerConfig
): Effect.Effect<
  {
    readonly runtime: DomainRuntime
    readonly context: DomainContext
    readonly honoApp: Readonly<Hono>
    /** The server's release of the desktop app's sessions (`desktop-session-serving.ts`). */
    readonly desktopSessions: DesktopSessionsRelease
  },
  ServerCreationError
> =>
  Effect.gen(function* () {
    // The private assets, read once and checked before anything else is built:
    // a missing, escaping, publicly served or mis-typed asset refuses the boot,
    // naming each one.
    const assets = yield* Effect.tryPromise({
      try: () =>
        loadPrivateAssets(config.app.assets, assetProjectDir(config.configPath), config.publicDir),
      catch: (cause: unknown) =>
        new ServerCreationError(
          `Sovrium could not read its private assets: ${formatRuntimeError(cause)}`
        ),
    })
    // Two listed folders serving one public path refuse the boot, naming both files.
    yield* Effect.tryPromise({
      try: () =>
        config.configPath === undefined || config.publicDirOptOut === true
          ? Promise.resolve([])
          : sharedPublicLayers(config.configPath, config.app.sharedFolders),
      catch: (cause: unknown) =>
        new ServerCreationError(new ConfigRejectedError(formatRuntimeError(cause))),
    })
    const issues = assets.ok ? assetTemplateIssues(config.app, assets.store) : assets.issues
    if (!assets.ok || issues.length > 0) {
      return yield* Effect.fail(
        new ServerCreationError(
          `Sovrium could not load its private assets:\n  ${issues.join('\n  ')}`
        )
      )
    }
    const skills = yield* loadAgentSkillsOrRefuse(config)
    // A server's boot sweeps what its config no longer times; a static render does not.
    const runtime = createDomainRuntime(config.app, assets.store, skills, {
      ...(config.publicDir === undefined ? {} : { publicDir: config.publicDir }),
      ...(config.configPath === undefined ? {} : { configPath: config.configPath }),
      ...carriedStateOf(config),
      atServerBoot: config.staticRender !== true,
    })
    return yield* servicesAndApp(config, runtime).pipe(releasedOnFailure(runtime))
  })

/** The runtime's services, built once, and the Hono app built from them. */
const servicesAndApp = (config: ServerConfig, runtime: DomainRuntime) =>
  Effect.gen(function* () {
    // An outside source refusing the config is the author's to fix, printed as a refusal, not a crash.
    const context = yield* Effect.tryPromise({
      try: () => runtime.context(),
      catch: (cause: unknown) =>
        cause instanceof TableSourceStartRefusal
          ? new ServerCreationError(new ConfigRejectedError(cause.message))
          : new ServerCreationError(
              `Sovrium could not build its application services: ${formatRuntimeError(cause)}`
            ),
    })
    // The auth instance the app built, kept for the server's desktop sessions.
    const built = { auth: { runtime: undefined, authInstance: undefined } as ResolvedAppAuth }
    // effect-promise: total -- `createHonoApp` is route registration plus one `realpath()`; it was awaited exactly this way before the runtime existed, and a throw from it is a programming error rather than an outcome.
    const honoApp = yield* Effect.promise(() =>
      buildHonoAppFromConfig(config, context, (auth) => {
        built.auth = auth
      })
    )
    // A real server boot, before its listener binds: an earlier run's desktop
    // sessions are deleted (a `--watch` restart's are handed over, not deleted)
    // and, under the desktop app, its requests answered.
    const desktopSessions =
      config.staticRender === true
        ? { end: Effect.void, handOver: Effect.void }
        : yield* desktopSessionsAtBoot(built.auth, Context.get(context, ProcessEnv), {
            bound: config.listener,
            takesOver: stateCarriedBy(config.carriedState) !== undefined,
            database: Context.get(context, Database),
            firstAccount: Effect.provide(mintFirstAccountToken(), context),
          })
    return { runtime, context, honoApp, desktopSessions }
  })

/**
 * `boot`, with `runtime` released when it fails, and the listener it bound,
 * if any, closed first.
 *
 * A runtime's layers are acquired in a scope only `dispose` closes, and a
 * build that fails part-way keeps what it had acquired: the realtime hub
 * (installed for the process), its sweeps, the database pool, the `LISTEN`
 * connections, the server's presence among the servers of its database. A
 * boot that stopped there left all of it running beside the next server of
 * the same process (a `--watch` restart, an in-process harness): the leftover
 * hub, the oldest installed, took that server's live connections, and judged
 * them by the refused configuration's rules, not its own. Released here, a
 * refused boot leaves nothing behind.
 */
export const releasedOnFailure =
  (runtime: Pick<DomainRuntime, 'dispose'>, listener?: RefusedListener) =>
  <A, E, R>(boot: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    boot.pipe(
      Effect.onError(() =>
        Effect.andThen(
          listener === undefined ? Effect.void : closeRefusedListener(listener),
          disposeDomainRuntime(runtime)
        )
      )
    )

/** A listener a refused boot closes. */
interface RefusedListener {
  readonly stop: (force?: boolean) => Promise<void>
}

/** Close the listener of a refused boot; one that will not close is logged, never hides why. */
const closeRefusedListener = (listener: RefusedListener): Effect.Effect<void> =>
  // effect-promise: total -- the rejection is caught: a listener that will not close must not hide why the boot failed.
  Effect.promise(() =>
    listener.stop(true).catch((cause: unknown) => {
      logError('[server] a refused boot could not close its listener', cause)
    })
  )

/** What a real server boot holds once its domain is built. */
interface BootDomain {
  readonly runtime: Pick<DomainRuntime, 'dispose'>
  readonly desktopSessions: DesktopSessionsRelease
}

/**
 * The domain a real server boot built, held by the boot's scope: when ANY
 * later step of the boot fails, the bind included, the boot's desktop sessions
 * end first (no longer accepted, no longer served, their rows deleted), while
 * the auth instance that deletes them still lives, and then the runtime is
 * released. A boot that succeeds keeps both: the server's stops release them.
 * Run inside `Effect.scoped` around the whole boot, so a step added later is
 * covered without naming it.
 */
export const heldUntilBooted = <A extends BootDomain, E, R>(build: Effect.Effect<A, E, R>) =>
  Effect.acquireRelease(build, (domain, exit) =>
    Exit.isFailure(exit)
      ? domain.desktopSessions.end.pipe(Effect.andThen(disposeDomainRuntime(domain.runtime)))
      : Effect.void
  )

/**
 * The listener a real server boot bound, held by the boot's scope: closed when
 * a later step fails, before the domain held with {@link heldUntilBooted} is
 * released (a scope releases in reverse order).
 */
export const boundUntilBooted = <A extends { readonly server: RefusedListener }, E, R>(
  bind: Effect.Effect<A, E, R>
) =>
  Effect.acquireRelease(bind, (bound, exit) =>
    Exit.isFailure(exit) ? closeRefusedListener(bound.server) : Effect.void
  )
