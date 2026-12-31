/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * In-process Sovrium server for E2E specs.
 *
 * WHY --- The spawned path pays a fresh child per boot, most of it loading the `src/`
 * module graph — identical work every time, thrown away when the child exits.
 * In-process, the graph is loaded ONCE per Playwright worker, and a boot costs about a
 * tenth of a spawned one.
 *
 * `reuseIfSame` (`./server-reuse`) removes a same-config re-boot where a step allows
 * it; every reuse decision is a `server-reuse` annotation in the Playwright report.
 *
 * REQUIRES A BUN RUNNER
 * ---------------------
 * `src/` imports Bun built-ins (`bun:sqlite` at
 * `src/infrastructure/database/drizzle/db-bun.ts`, plus `drizzle-orm/bun-sql`).
 * Node's ESM loader cannot resolve the `bun:` protocol at all, so this mode is
 * only viable when Playwright itself runs under Bun. That is why
 * `assertBunRuntime` below fails LOUDLY rather than falling back to spawn: a
 * silent fallback would make a green run indistinguishable from one that never
 * exercised this path.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * --------------------------------
 * It does NOT go through `src/index.ts`'s `start()`, which calls
 * `installShutdownHandlers` — `process.on('SIGTERM')` handlers that call
 * `process.exit`, which inside a Playwright worker would kill the worker at
 * teardown. It therefore also skips `startServer`'s boot gates
 * (`validateRequiredEnvVars`, `validateTelemetryConfiguration`, the AI gate,
 * the bootstrap-token flow), so a step asserting on a boot REFUSAL boots on the
 * spawned path: `startServerWithSchema(schema, { mode: 'spawn' })` for that one
 * call. That is why this mode is opt-in per file.
 *
 * ONE DATABASE ENGINE PER WORKER
 * ------------------------------
 * The first database engine a worker boots in-process stays bound for the
 * worker's life. The repositories resolve their dialect-specific table objects
 * once, at module load, through `resolveDialectSchema`
 * (`src/infrastructure/database/drizzle/dialect-schema.ts`), and `resetDbCache`
 * rebuilds only the connection. A later boot on the other engine would fail with
 * a `SchemaInitializationError` about `system_schema_checksum` (Postgres) or
 * `system.schema_checksum` (SQLite), so `startInProcessServer` refuses it up
 * front (`./inprocess-engine-binding`). A file that boots SQLite at all —
 * `databaseEngine: 'sqlite'`, `eachDialect`, `rawDatabaseUrl`, a dialect loop —
 * stays on `serverMode: 'spawn'`, or boots that one call with `mode: 'spawn'`.
 *
 * It builds through the real `ServerFactory` + `PageRenderer` services — the
 * same seam `static-language-generators.ts` already uses with `silent: true` —
 * so the renderers are production wiring, not a re-implementation. A
 * re-implemented renderer would make a flipped spec green while the spawned
 * path stayed the only real one.
 */

/* eslint-disable max-params -- mirrors `startCliServer`'s 5-parameter shape so the two modes dispatch identically */
import { rm } from 'node:fs/promises'
import { announceStartedDatabase } from './default-database'
import { toBootFailure } from './inprocess-boot-failure'
import { engineBindingRefusal, engineOfDatabaseUrl } from './inprocess-engine-binding'
import { applyInProcessEnv, bootEnvOf, restoreInProcessEnv } from './inprocess-env'
import { refuseSharedLocalhostPort } from './localhost-address'
import { buildServerEnv, clientHostForServerEnv } from './server'
import type { AiTestHelper } from './ai'
import type { DatabaseEngine } from './inprocess-engine-binding'
import type { AdminBootstrapOptions, KnowledgeFileSeed } from './server'
import type { StorageTestHelper } from './storage'

/** Handle returned to the fixture; mirrors what the spawned path exposes. */
export interface InProcessServerHandle {
  readonly url: string
  readonly port: number
  /** Stop the server and remove its temp dirs. Does NOT touch `process.env`. */
  readonly stop: () => Promise<void>
  /**
   * Restore `process.env` to what it was before THIS server applied its own.
   *
   * Deliberately separate from `stop()`. `startServerWithSchema` starts the replacement
   * server BEFORE stopping the outgoing one (so a restart mid-test never leaves the
   * spec pointing at a dead port), which means the outgoing server's stop runs while
   * the NEW server's environment is live. Restoring inside `stop()` would therefore
   * revert the new server's `DATABASE_URL` out from under it and every subsequent
   * request would answer 500; `STATIC-INPROCESS-ISOLATION-REGRESSION`, whose second
   * boot is exactly this sequence, holds it. The fixture instead keeps the FIRST
   * handle's restore and calls it once, after the last server has stopped.
   */
  readonly restoreEnv: () => void
}

/**
 * Refuse to run under Node instead of degrading to spawn.
 *
 * A silent fallback is the failure mode worth designing out: the suite would
 * stay green while `serverMode: 'inprocess'` quietly meant nothing, and the
 * first person to notice would be whoever measured no speed-up.
 */
const assertBunRuntime = (): void => {
  if (process.versions.bun === undefined) {
    throw new Error(
      "serverMode: 'inprocess' requires the Playwright runner to be Bun, but this worker is Node " +
        `(node ${process.versions.node}).\n` +
        'The Sovrium server imports Bun built-ins (bun:sqlite, drizzle-orm/bun-sql) that Node cannot ' +
        'load, so the in-process path cannot work here.\n' +
        'See ADR-028 (docs/architecture/decisions/028-playwright-runner-stays-on-node.md). Either run ' +
        "the suite under Bun, or boot this call with `{ mode: 'spawn' }` (or drop the file's " +
        "`test.use({ serverMode: 'inprocess' })`)."
    )
  }
}

/**
 * `provisionRootSecret` is a process-wide memo (auth signing, token encryption
 * and signed storage URLs all read the same value), so it runs once per worker
 * rather than once per server.
 */
let rootSecretProvisioned = false

/**
 * The database engine this worker's first in-process boot bound. The `src/`
 * repositories latch their dialect-specific table objects at module load
 * (`resolveDialectSchema`), and nothing in the graph un-latches them, so every
 * later in-process boot in this worker must use the same engine — see
 * `./inprocess-engine-binding` for the rule and its refusal message.
 */
let boundEngine: DatabaseEngine | undefined

/**
 * The `src/` module graph, imported LAZILY and memoised per worker.
 *
 * Lazy so a worker running only spawn-mode files never pays the ~600 ms import:
 * a static import here would be hoisted into `specs/fixtures.ts` and charged to
 * every spec in the suite.
 */
type ServerGraph = Awaited<ReturnType<typeof loadServerGraph>>
let graphPromise: Promise<ServerGraph> | undefined

const loadServerGraph = async () => {
  const [
    { Effect },
    { startServer },
    { decodeAppConfigObject },
    { provisionRootSecret },
    { resetDbCache },
    { createAppLayer },
    { clearPageCache },
    { clearCSSCache },
    { clearTransformCache },
    { resetRateLimitersForTests },
    { formatRuntimeError },
  ] = await Promise.all([
    import('effect'),
    import('@/application/use-cases/server/start-server'),
    import('@/application/use-cases/config/decode-app-config'),
    import('@/infrastructure/crypto/root-secret'),
    import('@/infrastructure/database/drizzle/db-bun'),
    import('@/infrastructure/layers/app-layer'),
    import('@/infrastructure/server/cache/page-cache-service'),
    import('@/infrastructure/css/cache/css-cache-service'),
    import('@/infrastructure/storage/transform-cache'),
    import('@/infrastructure/process/sliding-window-limiter'),
    import('@/infrastructure/logging/format-runtime-error'),
  ])
  return {
    Effect,
    startServer,
    decodeAppConfigObject,
    provisionRootSecret,
    resetDbCache,
    createAppLayer,
    clearPageCache,
    clearCSSCache,
    clearTransformCache,
    resetRateLimitersForTests,
    formatRuntimeError,
  }
}

const serverGraph = async (): Promise<ServerGraph> => {
  graphPromise ??= loadServerGraph()
  return await graphPromise
}

// `applyInProcessEnv` / `restoreInProcessEnv` (`./inprocess-env`) write this
// server's environment onto the worker and put it back. They live in their own
// module because the CLI helpers read the same registry: a CLI child spawned
// while this server is live starts from `childBaseEnv()`, the worker's env with
// every live overlay reverted, so it never inherits this server's lock or data
// dir. Restoring matters more than it looks: Playwright REUSES the worker across
// tests, so a key left behind by test N is visible to test N+1.

/**
 * Boot a Sovrium server inside the Playwright worker process.
 *
 * Signature mirrors `startCliServer` so `startServerWithSchema` dispatches
 * between the two without reshaping its call site.
 */
export async function startInProcessServer(
  appSchema: object,
  databaseUrl?: string,
  adminBootstrap?: AdminBootstrapOptions,
  rateLimitWindowSeconds?: number,
  options?: {
    useAi?: boolean
    useStorage?: boolean
    env?: Record<string, string>
    storage?: StorageTestHelper
    ai?: AiTestHelper
    knowledgeFiles?: ReadonlyArray<KnowledgeFileSeed>
    sqlitePath?: string
    rawDatabaseUrl?: string
    dataDir?: string
  }
): Promise<InProcessServerHandle> {
  assertBunRuntime()

  // Exactly the environment the spawned path computes — one source of truth, so the two
  // modes cannot drift. Notably includes SOVRIUM_CSS_FILE, without which every boot
  // recompiles Tailwind.
  const { env, lockDir, knowledgeDir } = await buildServerEnv(
    appSchema,
    databaseUrl,
    adminBootstrap,
    rateLimitWindowSeconds,
    options
  )

  // One database engine per worker (`./inprocess-engine-binding`). Checked
  // BEFORE the environment is applied, so a refusal leaves the worker as it was.
  // The effective URL is the one the graph will see: `applyInProcessEnv` only writes the
  // keys `env` carries, so an absent `DATABASE_URL` leaves the worker's own.
  const requestedEngine = engineOfDatabaseUrl(env.DATABASE_URL ?? process.env.DATABASE_URL)
  const refusal = engineBindingRefusal(boundEngine, requestedEngine)
  if (refusal !== undefined) {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    if (knowledgeDir !== undefined) {
      await rm(knowledgeDir, { recursive: true, force: true }).catch(() => {})
    }
    throw new Error(refusal)
  }
  boundEngine = requestedEngine

  // Each boot starts from the worker's baseline plus its own keys: every key an earlier boot of the
  // same test wrote and this one does not name goes back, and it compiles around the shared
  // Tailwind cache when its compile env is not the one the engine latched (`bootEnvOf` in
  // `./inprocess-env`).
  const snapshot = applyInProcessEnv(bootEnvOf(env))
  // 127.0.0.1 unless the spec set its own `SOVRIUM_BIND_HOST` — the spawned
  // path's bind, resolved the way the server resolves it (`HOSTNAME` is not
  // read). See TEST_SERVER_BIND_HOST for why the harness never binds or
  // addresses `localhost`.
  const bindHost = env.SOVRIUM_BIND_HOST || 'localhost'

  // The graph is imported AFTER the environment is applied, and that order is
  // load-bearing rather than incidental. Modules under `src/` resolve the
  // database dialect from `DATABASE_URL` at import time; importing first — with
  // the variable still unset — latches the zero-config SQLite default for the
  // worker's whole lifetime, so the connection is then built from the Postgres
  // URL while the table names stay SQLite-flavoured (`system_schema_checksum`
  // instead of `system.schema_checksum`). That fails only on the FIRST boot in
  // a worker, which is exactly the kind of order-dependent bug a reused process
  // introduces and a fresh child process cannot have.
  const g = await serverGraph()

  const cleanupDirs = async (): Promise<void> => {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    if (knowledgeDir !== undefined) {
      await rm(knowledgeDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  try {
    if (!rootSecretProvisioned) {
      g.provisionRootSecret()
      rootSecretProvisioned = true
    }

    // `getDb()` memoises its client against whatever DATABASE_URL was live at
    // the first call. Without this, test N+1 silently queries test N's
    // database — the process-global contamination `resetDbCache`'s own doc
    // comment warns about.
    g.resetDbCache()

    // Page cache keys on path, which repeats across configs. CSS cache keys on
    // theme + class candidates, which also repeat, and the resized-image cache
    // on bucket + file name + size, which repeat too. All are process-global and
    // survive a server stop, so all are cleared per boot.
    await g.Effect.runPromise(g.Effect.all([g.clearPageCache, g.clearCSSCache]))
    g.clearTransformCache()

    // The image variant cache is module-level as well, and keys on file key,
    // transform params and bucket name: two tests of one file often use the same
    // ones. It keeps plain downloads too, so a boot starts with it empty and
    // answers a file from its own store.
    g.clearTransformCache()

    // Every rate limiter (sign-in, sign-up, admin, tables, AI, MCP, forms…) is
    // module-level too, so a worker that boots several servers would carry one
    // boot's sign-ins into the next and answer 429 on a fresh server.
    g.resetRateLimitersForTests()

    const decoded = g.decodeAppConfigObject(appSchema)
    if (!decoded.valid) {
      throw new Error(
        `Sovrium refused this configuration — nothing was started.\n\n${decoded.errors.join('\n')}`
      )
    }
    const validatedApp = decoded.app

    const instance = await g.Effect.runPromise(
      // `startServer`, NOT `serverFactory.create`. The factory binds a listener and
      // nothing else; the BOOT SEQUENCE around it lives in `startServer` —
      // `runMigrations`, then `bootstrapAdminAndToken`, which is what turns
      // `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD` into a real admin user
      // (`start-server.ts:249,271`). Calling the factory directly would skip both, and
      // every spec passing `adminBootstrap` would sign in against a user that was never
      // created and get `401 INVALID_EMAIL_OR_PASSWORD`.
      //
      // `reload: true` suppresses only the multi-line startup banner. It
      // deliberately KEEPS the lock file, its cleanup registration and the
      // `[server] listening on` line; the cleanup registration is install-once
      // (`infrastructure/server/lock-file-cleanup.ts`), so nothing stacks
      // across the boots a reused worker performs.
      //
      // What is still skipped, and only this: `installShutdownHandlers`, which
      // lives one level up in `src/index.ts`'s `start()` and registers
      // `process.on('SIGTERM')` handlers that call `process.exit` — inside a
      // Playwright worker those would kill the worker at teardown.
      g
        .startServer(appSchema, { port: 0, hostname: bindHost, reload: true })
        .pipe(g.Effect.provide(g.createAppLayer(validatedApp.auth)))
    )

    // `Bun.serve()`'s `port` is optional in the type (a unix-socket server has
    // none). We always bind TCP on port 0, so an absent port means the listener
    // never came up — fail loudly rather than hand the spec `undefined` and let
    // it navigate to `http://localhost:undefined`.
    const port = instance.server.port
    if (port === undefined) {
      await g.Effect.runPromise(instance.stop)
      throw new Error('In-process server bound no TCP port')
    }

    const clientHost = clientHostForServerEnv(env)
    try {
      await refuseSharedLocalhostPort({ clientHost, bindHost, port })
    } catch (error) {
      await g.Effect.runPromise(instance.stop)
      throw error
    }

    announceStartedDatabase(process.env.DATABASE_URL)
    return {
      url: `http://${clientHost}:${String(port)}`,
      port,
      stop: async () => {
        await g.Effect.runPromise(instance.stop)
        await cleanupDirs()
      },
      restoreEnv: () => {
        restoreInProcessEnv(snapshot)
      },
    }
  } catch (error) {
    // Boot failed — put the worker's env back before rethrowing, or the next
    // test in this worker inherits a half-applied environment.
    restoreInProcessEnv(snapshot)
    await cleanupDirs()
    // The CLI's `start()` turns a failed boot into an Error carrying the
    // formatted refusal; `startServer` alone rejects with the raw tagged value.
    // Without this, a refused in-process boot reads as no rejection at all to
    // `rejects.toThrow` (`./inprocess-boot-failure`).
    throw toBootFailure(error, g.formatRuntimeError)
  }
}
