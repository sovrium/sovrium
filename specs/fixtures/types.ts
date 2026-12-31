/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AiTestHelper } from './ai'
import type { AuthPolicy } from './auth-policy'
import type { ConnectionTokenSeed } from './connection-token-seed'
import type { MailpitHelper } from './email'
import type { McpTestHelper } from './mcp'
import type { MockServer } from './mock-server'
import type { OAuthTestHelper } from './oauth'
import type { PeerServer, PeerServerOptions } from './peer-server'
import type { BootstrapServerHandle } from './schema-management'
import type { ExecuteQueryOptions } from './sql-write-notice'
import type { StorageTestHelper } from './storage'
import type { WebhookTestHelper } from './webhook'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'

/**
 * App schema type for E2E test fixtures.
 *
 * Uses the real AppEncoded type from the domain layer for full type safety
 * and autocomplete (top-level keys AND nested structures like tables, fields, auth).
 *
 * Tests that intentionally pass invalid schemas (to verify runtime validation errors)
 * should use @ts-expect-error above the offending line.
 */
type TestAppSchema = AppEncoded

/**
 * Auth-related types for test fixtures
 */
export type AuthUser = {
  id: string
  email: string
  name: string
  emailVerified: boolean
  role?: string
  createdAt: string
  updatedAt: string
}

export type AuthSession = {
  id: string
  userId: string
  token: string
  expiresAt: string
}

export type SignUpData = {
  email: string
  password: string
  name: string
}

export type SignInData = {
  email: string
  password: string
  rememberMe?: boolean
}

export type AuthResult = {
  user: AuthUser
  session?: AuthSession
  token?: string // Convenience alias for session.token
}

/**
 * API Key types for test fixtures
 *
 * Shapes mirror `@better-auth/api-key`'s own responses. Note that `key` is
 * present ONLY on the create response — `list` and `get` strip it, so it is
 * absent here rather than optional-and-sometimes-populated.
 */
export type ApiKey = {
  id: string
  name: string | null
  /** Owner id. The plugin calls this `referenceId`, never `userId`. */
  referenceId: string
  start: string | null
  expiresAt: string | null
  createdAt: string
  metadata?: Record<string, unknown>
}

export type ApiKeyCreateData = {
  name?: string
  expiresIn?: number // Seconds until expiration
  metadata?: Record<string, unknown>
}

export type ApiKeyResult = {
  id: string
  key: string // The actual API key value (shown only once)
  name: string | null
  expiresAt: string | null
  createdAt: string
  metadata?: Record<string, unknown>
}

/**
 * Two-Factor types for test fixtures
 */
export type TwoFactorSetupResult = {
  secret: string
  qrCode: string
  backupCodes?: string[]
}

export type TwoFactorVerifyResult = {
  success: boolean
}

/**
 * Admin types for test fixtures
 */
export type AdminCreateUserData = {
  email: string
  name: string
  password: string
  emailVerified?: boolean
  role?: string
}

export type AdminUserResult = {
  user: AuthUser & { role?: string }
}

/**
 * CLI Server result type for config file-based startup
 */
export type CliServerResult = {
  process: ChildProcess
  url: string
  port: number
  lockDir: string
  /**
   * The server's `SOVRIUM_DATA_DIR` — its private `.sovrium/` tree (zero-config
   * SQLite database, local storage, compiled CSS). Isolated per spawn, so a
   * spec that needs to inspect the database can reach it without guessing.
   */
  dataDir: string
  cleanup: () => Promise<void>
}

/**
 * Result type for CLI output capture
 * @public
 */
export type CliOutputResult = {
  output: string
  exitCode: number | null
  process: ChildProcess
}

/**
 * Database query execution function type.
 *
 * On PostgreSQL a call that may have written sends the signed write notice a
 * running server needs to see it (`./sql-write-notice`); `{ announce: false }`
 * sends none, for a spec about a write nobody announced. SQLite needs no notice.
 */
export type ExecuteQueryFn = (
  query: string | string[],
  params?: unknown[],
  options?: ExecuteQueryOptions
) => Promise<{
  rows: any[]
  rowCount: number
  [key: string]: any
}>

/**
 * Server fixture types
 */
/**
 * What one `startServerWithSchema` call booted, read-only. A `reuseIfSame` call
 * that kept the running server answers that server's values.
 *
 * Its use is a CLI verb run against the SAME install the test server runs on:
 * `sovrium reindex`, `sovrium migrate`, an export. Hand the child what the
 * server got: `installEnvOf(server)` (`./install-env`) is all three values.
 *
 * ```ts
 * const server = await startServerWithSchema(app)
 * await captureCliCommand('reindex', [configPath], {
 *   env: { ...ai.getEnv(), ...installEnvOf(server) },
 * })
 * ```
 *
 * The first two are `undefined` when the boot set none: a `rawDatabaseUrl: ''` boot, or
 * an `env` override that names neither. Never mutate the database through this
 * URL while asserting on `executeQuery` from another connection without
 * thinking about ordering: it is the very database the server holds open.
 */
export interface StartedServer {
  /** The server's base URL (`http://127.0.0.1:<port>`). */
  readonly url: string
  /**
   * The `DATABASE_URL` the server booted with, exactly as it received it:
   * `postgres://…` for the default Postgres clone, `file:<path>` for a SQLite
   * boot (`databaseEngine: 'sqlite'` or `useDatabase: false`), the verbatim
   * value of `rawDatabaseUrl`, or the `env.DATABASE_URL` a spec passed, which
   * wins over all of them as it does for the server.
   */
  readonly databaseUrl: string | undefined
  /** The server's `SOVRIUM_DATA_DIR`: the test's private install directory, or the spec's own. */
  readonly dataDir: string | undefined
  /**
   * The `STORAGE_*` settings the server booted with: the test's own bucket, or
   * what the spec's `env` said instead. Empty on `useStorage: false`. A verb
   * that deletes or reads files needs them to reach the files.
   */
  readonly storageEnv: Readonly<Record<string, string>>
  /**
   * The spawned server's PID, as `PeerServer.pid` gives a peer's: the process
   * itself (`bun run <entry>` and the binary run in the spawned process), so a
   * spec may signal it by PID (`SIGSTOP`/`SIGCONT` to stall it as a busy host
   * does), never by pattern. `undefined` in-process (`serverMode: 'inprocess'`:
   * the server IS the Playwright worker) and on the reference machine, where
   * the spawned process is the exec shim, not the server.
   */
  readonly pid: number | undefined
}

export type ServerFixtures = {
  /**
   * How `startServerWithSchema` boots the server.
   *
   * - `'spawn'` (default) — a child Sovrium per boot (source, or the compiled binary:
   *   see `serverRuntime`), and the only mode exercising the real CLI entry point, its
   *   boot gates and its stdout.
   * - `'inprocess'` — builds the server inside the Playwright worker through the real
   *   `ServerFactory` + `PageRenderer` seam. Pays the `src/` module graph once per
   *   worker instead of once per boot (an in-process boot costs about a tenth of a
   *   spawned one). REQUIRES the runner to be Bun; under Node it throws rather than
   *   falling back, naming ADR-028.
   *
   * Set it per FILE, never globally:
   *
   * ```ts
   * test.use({ serverMode: 'inprocess' })
   * ```
   *
   * and override it for ONE call with `startServerWithSchema(schema, { mode })`:
   * an in-process file boots the single step that needs a child process (its
   * stdout, a boot refusal) with `mode: 'spawn'` instead of leaving the mode.
   *
   * Keep a spec on `'spawn'` when it asserts on a boot REFUSAL or on server
   * stdout, when it uses `startAuthenticatedServerWithSchema`,
   * `startBootstrapServer`, `startCliServerWithConfig` or `generateStaticSite`,
   * when it is `@packaging`, or when it varies `TRUSTED_PROXY_HOPS` (the
   * `cachedHops` latch in `src/presentation/api/middleware/client-ip.ts` is a
   * process-wide memo with no reset hook), or when it boots SQLite
   * (`databaseEngine: 'sqlite'`, `useDatabase: false` — which boots a private
   * SQLite file, not "no database" — `eachDialect`, `rawDatabaseUrl`, a dialect
   * loop): the first database engine a worker boots stays bound for the
   * worker's life, because the repositories resolve their tables once at module
   * load (`resolveDialectSchema`) and `resetDbCache` does not rebind them. A
   * second engine in one in-process worker is REFUSED with that explanation
   * (`./inprocess-engine-binding`); the per-call `mode: 'spawn'` is the escape.
   *
   * More rules for an in-process file:
   *
   * - **A CLI child beside an in-process server is handled.** The in-process boot
   *   writes its environment onto the worker's `process.env` (lock dir, `DATABASE_URL`,
   *   `options.env`, …), so a child spawned from it as it stands would inherit the
   *   server's `SOVRIUM_LOCK_DIR` and refuse as "Server already running". Every CLI
   *   helper (`startCliWithConfigFile`, `startAssetProject`, `captureCliCommand`,
   *   `startBootstrapServer`, a `mode: 'spawn'` boot, …) starts from `childBaseEnv()`
   *   (`./inprocess-env`): the worker's env with every live in-process overlay
   *   reverted, the caller's `env` on top. A file that spawns such a child may run
   *   in-process.
   * - **Env read into module state at boot does not follow a per-step `env`
   *   in-process.** The graph is loaded once per worker, and a module that
   *   latches a variable at import or first boot (the AI and office providers,
   *   `ECO_*`, `SOVRIUM_ALLOW_PRIVATE_NETWORK` / `…_OUTBOUND`, `MCP_*`, CORS)
   *   keeps the first value it saw. A step that varies one of those boots with
   *   `mode: 'spawn'`, or the file stays on `'spawn'`. By design: the cure would
   *   be a reset hook per module.
   * - **The storage provider DOES follow each boot.** It is read when the boot's layer
   *   is built, and every in-process boot resets `STORAGE_*` to the worker's baseline
   *   before applying its own (`withPerBootResets`, `./inprocess-env`), so a boot on
   *   `useStorage: false` after a MinIO boot in the same test does not keep the S3
   *   variables. No spawn needed for that. `ECO_*` and `SOVRIUM_FORCE_NATIVE_FREE_CSS`
   *   are reset the same way, so a boot that does not name an eco lever runs under the
   *   worker's own value — which is NOT the same as a module re-reading it (the latch
   *   above stands).
   * - **The Tailwind compile cache follows the latch.** A boot whose
   *   `ECO_DESIGN_LAYER` or compile path differs from the worker's first boot
   *   compiles fresh with the cache off (`withCompileCacheGuard`), because the
   *   engine's cache key was fixed under the first boot's values.
   */
  serverMode: 'spawn' | 'inprocess'

  /**
   * What runs a SPAWNED Sovrium — every `startServerWithSchema` boot in spawn
   * mode and every CLI helper (`captureCliCommand`, `startCliWithConfigFile`,
   * `generateStaticSite`, …). One resolver decides: `specs/fixtures/spawn-sovrium.ts`.
   *
   * - `'auto'` (default) — the compiled binary when `SOVRIUM_E2E_BINARY` names
   *   a FRESH one (`bun run build:binary`; a stale binary stops the run with the
   *   rebuild command, it never falls back), otherwise `bun run src/cli/index.ts`.
   * - `'source'` — always source. Pin it per file for behaviour that only
   *   exists there: sqlite-vec acceleration (a compiled binary never loads a
   *   native SQLite extension, Bun #30717, on any platform), a `src/` path
   *   asserted in a stack or a message (binary frames are `/$bunfs/root/…`),
   *   and anything driving `bun --watch`.
   *
   * ```ts
   * test.use({ serverRuntime: 'source' })
   * ```
   */
  serverRuntime: 'auto' | 'source'

  /** Auto fixture applying `serverRuntime` to the plain-function CLI helpers. */
  serverRuntimePin: void

  // Browser locale for i18n testing
  browserLocale: string | undefined

  // Analytics mocking to prevent flakiness
  mockAnalytics: boolean

  // Request context
  request: APIRequestContext

  /**
   * Everything the spawned server(s) have printed on stdout + stderr so far,
   * startup banner included, concatenated in arrival order.
   *
   * Use it to assert on a log line the platform promises an OPERATOR — a
   * startup phase line, a degradation warning, a boot-time refusal reason.
   * Accumulates across server restarts within one test, so a spec that boots
   * several servers reads them as one stream.
   *
   * TWO RULES, because a log assertion is the easiest kind to make vacuous:
   *
   *  - **Prove the channel is live before asserting an ABSENCE.** "the line is
   *    not there" and "nothing was captured" are the same string. Pair every
   *    `not.toContain` / count-did-not-grow assertion with a positive control
   *    — some OTHER line the same traffic must have produced.
   *  - **Spawn or `mode: 'spawn'`.** An in-process server has no child process
   *    and therefore no stdout to read; calling this while the live server is
   *    in-process THROWS rather than answering an empty string, which would
   *    silently pass every absence assertion. An in-process file boots the
   *    step it reads with `startServerWithSchema(schema, { mode: 'spawn' })`;
   *    in-process boots contribute nothing to the stream.
   */
  serverOutput: () => string

  // Server startup with schema
  startServerWithSchema: (
    appSchema: TestAppSchema,
    options?: {
      useDatabase?: boolean
      /** Disable AI mock server env vars (default: true — always-on like SMTP) */
      useAi?: boolean
      /** Disable S3/MinIO storage env vars (default: true — always-on like SMTP) */
      useStorage?: boolean
      /**
       * Which database engine the spawned server runs against.
       *
       * - `'postgres'` (default) — provisions an isolated PostgreSQL test database by
       *   cloning the shared template and passes `DATABASE_URL` to the server.
       * - `'sqlite'` — runs the server in SQLite mode against a unique per-test
       *   `.db` file under the OS temp dir. The SQLite path is wired via
       *   `DATABASE_URL=file:<path>` (a single scheme-discriminated var; the
       *   two engines are mutually exclusive). `executeQuery` routes to the
       *   SQLite engine for the rest of the test.
       *
       * A value named here is always kept. Left out, `E2E_DATABASE` decides for
       * one targeted run (`./default-database`).
       *
       * @default 'postgres'
       */
      databaseEngine?: 'postgres' | 'sqlite'
      /**
       * Explicit SQLite database file path. Only honored when
       * `databaseEngine` is `'sqlite'`. When omitted, a unique per-test temp
       * file is allocated automatically. A real on-disk file is required (not
       * `:memory:`) so the spawned server process and the in-fixture
       * `executeQuery` connection share the same database.
       */
      sqlitePath?: string
      /**
       * Raw `DATABASE_URL` emitted verbatim to the spawned server (no `file:`
       * wrapping). Takes precedence over `sqlitePath` and the cloned Postgres
       * URL, letting specs drive the full `DATABASE_URL` scheme grammar —
       * `file:`, `sqlite:`, `sqlite://`, `:memory:`, and the rejection cases
       * (unknown scheme / bare path). The rejection cases surface as a
       * deterministic boot failure, so a spec asserts them with
       * `await expect(startServerWithSchema(...)).rejects.toThrow(...)`.
       *
       * Independent of `databaseEngine` — when set, it overrides whatever
       * `DATABASE_URL` the engine selection would otherwise produce. `:memory:`
       * is in-process and cannot be observed by the in-fixture `executeQuery`
       * connection, so specs using it assert via HTTP only.
       */
      rawDatabaseUrl?: string
      database?: { url?: string }
      adminBootstrap?: {
        email?: string
        password?: string
        name?: string
      }
      /**
       * Custom environment variables passed to the CLI server process.
       * Spread last in the env object, so they override all defaults
       * (AI mock, storage mock, SMTP, etc.).
       *
       * @example
       * ```typescript
       * await startServerWithSchema(
       *   { name: 'my-app' },
       *   { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test' } }
       * )
       * ```
       */
      env?: Record<string, string>
      /**
       * Override rate limit window in seconds (default: 5).
       * Increase for auth tests with bcrypt where 20 sequential requests
       * may exceed the default 5s window on slow CI machines.
       */
      rateLimitWindowSeconds?: number
      /**
       * Seed knowledge files for AI RAG document tests.
       * Files are created in the knowledge directory before server start.
       *
       * @example
       * ```typescript
       * await startServerWithSchema(
       *   { name: 'my-app' },
       *   {
       *     knowledgeFiles: [
       *       { path: 'manual.md', content: '# Product Manual' },
       *       { path: 'faq.txt', content: 'Q: How? A: Like this.' },
       *     ],
       *     env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
       *   }
       * )
       * ```
       */
      knowledgeFiles?: ReadonlyArray<{ readonly path: string; readonly content: string }>
      /**
       * Override the server-start budget (attempts × 100ms) used while waiting
       * for the spawned server to print its port banner. Defaults to 50 locally
       * / 300 on CI. Raise it for specs whose boot is legitimately heavy — e.g.
       * `runTypescript` code actions, which load the TypeScript compiler plus
       * ~109 `lib.*.d.ts` and type-check every body BEFORE binding the port.
       *
       * @example
       * ```typescript
       * // ~30s local budget for a runTypescript-heavy regression
       * await startServerWithSchema(schema, { serverStartMaxAttempts: 300 })
       * ```
       */
      serverStartMaxAttempts?: number
      /**
       * Stop the running server BEFORE starting this one, instead of after.
       * For a restart of the same app on the same database, where the boot
       * itself does work against it (a catch-up, a migration): with the
       * default order two servers share the database while the new one
       * boots. The old server is then no fallback if the new boot fails.
       * A spawned server is stopped gracefully and its exit waited for; the
       * call throws if it had to be killed.
       */
      stopPreviousFirst?: boolean
      /**
       * Boot this server on a database of its own instead of the one the test
       * has used so far.
       *
       * Every `startServerWithSchema` call inside one test reuses the same
       * database by default, which is right for a restart and wrong for a
       * DIFFERENT app: rebooting onto a narrower schema is a column drop the
       * migration refuses (Postgres), and a schema swap takes the ALTER path
       * (SQLite). This option is what lets several apps live in one
       * `@regression` test as re-boot steps.
       *
       * What it resets:
       * - the database: a new template clone on Postgres, a new `.db` file on
       *   SQLite (or a new private file under `useDatabase: false`);
       * - the engine marker, so `executeQuery` follows the new database on the
       *   engine this call boots (`databaseEngine`, default Postgres);
       * - the browser context's cookies, so no session from the previous app
       *   reaches the new one (cookies are not isolated by port).
       *
       * What it does NOT reset: the storage bucket, the AI and webhook mock
       * servers, the mail catcher, `localStorage`, and anything a spec keeps in
       * its own variables. Scope those assertions per step.
       *
       * Every database a test leaves behind is dropped at teardown, after the
       * last server has stopped. It cannot be combined with `rawDatabaseUrl`
       * or `database.url`, whose database the caller owns.
       */
      freshDatabase?: boolean
      /**
       * Boot THIS call in another mode than the file's `serverMode`. The
       * outgoing server of either kind is stopped once the new one is up, and
       * teardown stops whichever is running. `mode: 'spawn'` inside an
       * in-process file is how a single step reads `serverOutput()` or asserts
       * a boot refusal; `mode: 'inprocess'` inside a spawn file needs a Bun
       * runner, exactly as the file-level option does.
       *
       * @default the file's `serverMode`
       */
      mode?: 'spawn' | 'inprocess'
      /**
       * Return the running server instead of booting, when this call would
       * boot an IDENTICAL one: same serialised schema, same options (this one
       * aside), same mode and runtime, and the running server has not exited
       * or been stopped since its boot. Otherwise it boots as usual. Either way
       * a `server-reuse` annotation on the test records what happened.
       *
       * OPT-IN ONLY, never the default. The database is shared across a
       * test's calls anyway, so a reuse loses only the server's in-memory
       * state — which is exactly what a restart step tests. **Restart or
       * boot-time behaviour under test → never reuse**: persistence across a
       * reboot, boot-time catch-up or migrations, schedulers re-arming, a
       * counter or cache that must start empty. It throws when combined with
       * `freshDatabase` or `stopPreviousFirst`, whose purpose is a real boot.
       * Semantics live in `specs/fixtures/server-reuse.ts`.
       *
       * @default false
       */
      reuseIfSame?: boolean
      /**
       * The harness's sign-up policy (`specs/fixtures/auth-policy.ts`). Under
       * `'harness'` a config declaring `auth` without `allowSignUp` boots with
       * `allowSignUp: true`, so the `signUp` / `createAuthenticated*` fixtures
       * work whatever the engine's default is. `'engine'` boots the config as
       * written: for the specs that test the engine's registration default.
       * An explicit `allowSignUp` in the config is kept under either value.
       *
       * @default 'harness'
       */
      authPolicy?: AuthPolicy
      /**
       * How the harness seeds per-user OAuth2 connection tokens when the
       * `signUp` fixture creates a user on THIS server, keyed by connection
       * name (`specs/fixtures/connection-token-seed.ts`). Harness-only: it is
       * never sent to the server and is not part of the app config.
       *
       * - `{ expired: true }` → every user gets an already-expired token, so
       *   the next injection runs a real refresh round-trip;
       * - `{ expiredFor: ['alice@example.com'] }` → only the listed users do.
       *
       * A connection absent from it keeps the default seeding (authorized on
       * a loopback `tokenUrl`, the sentinel pair otherwise).
       *
       * @example
       * ```typescript
       * await startServerWithSchema(app, {
       *   connectionTokenSeed: { 'mock-oauth': { expired: true } },
       * })
       * ```
       */
      connectionTokenSeed?: ConnectionTokenSeed
    }
  ) => Promise<StartedServer>

  /**
   * Start a SECOND server process beside the one `startServerWithSchema` runs:
   * the same app on the same PostgreSQL database, with the same encryption key
   * and the first boot's `env`, on its own port. Stop it with `peer.stop()` (or
   * `peer.crash()`); whatever still runs at the end of the test is stopped
   * before the first server. PostgreSQL only, and only after a first server.
   *
   * @example
   * ```typescript
   * await startServerWithSchema(app, { mode: 'spawn', env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
   * const peer = await startPeerServer()
   * const asInes = await peer.requestAs(page)       // her session, on the peer
   * expect((await asInes.get('/board')).status()).toBe(200)
   * await peer.stop()
   * ```
   *
   * Contract and limits: `specs/fixtures/peer-server.ts`.
   */
  startPeerServer: (options?: PeerServerOptions) => Promise<PeerServer>

  /**
   * Execute raw SQL against the test database.
   *
   * SEEDING TRAP — WRITING AN IDENTITY COLUMN EXPLICITLY BREAKS THE NEXT
   * AUTO-ID INSERT. A raw
   *
   *   executeQuery("INSERT INTO shipments (id, code) VALUES (1, 'SHP-1')")
   *
   * stores the row but does NOT advance the table's identity sequence, because
   * the sequence is only consulted when the column is omitted. The next INSERT
   * that lets the engine assign an id therefore draws 1 again and dies on the
   * primary-key constraint — Postgres raises `duplicate key value violates
   * unique constraint "<table>_pkey"`, which a route surfaces as a 409.
   *
   * The failure lands on whichever request happens to insert FIRST, so it is
   * caller-independent and reads exactly like an authorization or validation defect in
   * whatever the spec was actually testing.
   *
   * PREFER: seed through the records API (`POST /api/tables/:t/records`) so the
   * sequence advances the way production advances it, and capture the returned
   * `id` rather than assuming `1`. Only reach for raw SQL when the row shape
   * cannot be expressed through the API — and then either omit the identity
   * column or repair the sequence, keeping in mind that `setval` is
   * Postgres-only and will not run on the SQLite lane.
   */
  executeQuery: ExecuteQueryFn

  /**
   * Spawn a Sovrium CLI server in bootstrap mode (no `AUTH_ADMIN_EMAIL`, no
   * pre-existing users). The server prints a one-time bootstrap token to
   * stdout at startup; this fixture parses it and returns it alongside the
   * server URL.
   *
   * The fixture auto-provisions an isolated PostgreSQL test database (or
   * reuses the one already created by `executeQuery` / `startServerWithSchema`
   * in the same test) and points the spawned server at it via `DATABASE_URL`,
   * so subsequent `executeQuery` calls observe the server's writes (e.g.
   * `system.sovrium_bootstrap_tokens`, `auth.user`).
   *
   * Multiple bootstrap servers within a single test SHARE the same database —
   * call this only when that's what you want (e.g. tests that need a clean
   * `bootstrap window` should be in separate Playwright tests).
   */
  startBootstrapServer: (schema?: Record<string, unknown>) => Promise<BootstrapServerHandle>

  // Static site generation
  generateStaticSite: (
    appSchema: TestAppSchema,
    config?: {
      baseUrl?: string
      basePath?: string
      deployment?: string
      languages?: string[]
      defaultLanguage?: string
      generateSitemap?: boolean
      generateRobotsTxt?: boolean
      generateManifest?: boolean
      bundleOptimization?: 'none' | 'basic' | 'aggressive'
      publicDir?: string
    }
  ) => Promise<string>

  // CLI server with config file
  startCliServerWithConfig: (options: {
    config: object | string
    format: 'json' | 'yaml' | 'yml'
    port?: number
    hostname?: string
    databaseUrl?: string
  }) => Promise<{ url: string; port: number }>

  // Auth fixtures
  signUp: (data: SignUpData) => Promise<AuthResult>
  signIn: (data: SignInData) => Promise<AuthResult>
  signOut: () => Promise<void>
  createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
  createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
  createAuthenticatedViewer: (data?: Partial<SignUpData>) => Promise<AuthResult>
  createAuthenticatedMember: (data?: Partial<SignUpData>) => Promise<AuthResult>
  /**
   * Sign up + authenticate a user, then set their global role to the custom `engineer`
   * role (a top-level operator role). When the live app config declares `engineer` as
   * the strictly-highest-level custom role, the engine resolves it to the
   * admin/operator tier via the implicit top-role rule — so this fixture exercises the
   * custom-top-role admit path that a literal `role === 'admin'` guard would falsely
   * 404. Dialect-aware, mirroring `createAuthenticatedMember`.
   */
  createAuthenticatedEngineer: (data?: Partial<SignUpData>) => Promise<AuthResult>

  // Email testing
  mailpit: MailpitHelper

  // Storage testing (MinIO S3-compatible)
  storage: StorageTestHelper

  // AI testing (mock OpenAI-compatible server)
  ai: AiTestHelper

  // Webhook receiver (in-process Bun server, captures outgoing webhook deliveries)
  webhook: WebhookTestHelper

  // Mock server (in-process, impersonates an OAuth2 provider AND a
  // generic HTTP API — replaces httpbin.org / httpstat.us / jsonplaceholder /
  // example.com image URLs). Specs use this to assert real protocol behavior
  // on the wire, not just dispatcher routing.
  mockServer: MockServer

  // MCP client helper (per-test JSON-RPC client wrapping the running server's
  // /mcp mount). Constructed lazily — does not connect until the spec calls
  // `mcpClient.connect('http', token)`. See `specs/fixtures/mcp.ts`.
  mcpClient: McpTestHelper

  // OAuth 2.1 / OIDC client helper (wraps Better Auth's oauth-provider plugin
  // endpoints under /api/auth/oauth2/*). Drives RFC 7591 dynamic client
  // registration, PKCE-S256 authorization-code flow, RFC 7009 revocation,
  // RFC 7662 introspection, and OIDC UserInfo. See `specs/fixtures/oauth.ts`.
  oauthClient: OAuthTestHelper

  // API Key fixtures (US-AUTH-API-KEYS). All four talk to the Better Auth
  // `api-key` plugin mounted under /api/auth, on the CLIENT path — the browser
  // context's session cookie identifies the owner, so ownership and permissions
  // are forced server-side and cannot be supplied here.
  createApiKey: (data?: ApiKeyCreateData) => Promise<ApiKeyResult>
  listApiKeys: () => Promise<ApiKey[]>
  deleteApiKey: (keyId: string) => Promise<void>
  /**
   * Credential header for a freshly minted key. `x-api-key` is the plugin's
   * header and the ONLY one Sovrium accepts — an `Authorization: Bearer` form
   * hits a middleware branch that resolves nothing (see US-AUTH-API-KEYS).
   */
  createApiKeyAuth: (data?: ApiKeyCreateData) => Promise<{ headers: { 'x-api-key': string } }>

  // Two-Factor fixtures
  enableTwoFactor: () => Promise<TwoFactorSetupResult>
  verifyTwoFactor: (code: string) => Promise<TwoFactorVerifyResult>
  disableTwoFactor: (code: string) => Promise<void>
  generateTotpCode: (secret: string) => string

  // Admin fixtures
  adminCreateUser: (data: AdminCreateUserData) => Promise<AdminUserResult>
  adminBanUser: (userId: string) => Promise<void>
  adminUnbanUser: (userId: string) => Promise<void>
  adminListUsers: (filters?: {
    search?: string
    role?: string
    banned?: boolean
  }) => Promise<{ users: AuthUser[] }>
  adminSetRole: (userId: string, role: string) => Promise<void>
}
