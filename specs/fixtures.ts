/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '@playwright/test'
import { AiTestHelper, generateAiTestId } from './fixtures/ai'
import { browserOriginOf, withBrowserOriginOnAuthPost } from './fixtures/auth-origin'
import { applyHarnessAuthPolicy } from './fixtures/auth-policy'
import { createTempConfigFile, cleanupTempConfigFile } from './fixtures/cli'
import { readListenerState } from './fixtures/cli-server-readiness'
import {
  seedConnectionTokensForUser,
  userScopedOAuth2Connections,
} from './fixtures/connection-token-seed'
import {
  SqliteTestManager,
  generateSqliteFilePath,
  migrateSqliteFile,
  withPgConcurrencyRetry,
} from './fixtures/database'
import { releaseDatabase } from './fixtures/database-loan'
import {
  announceStartedDatabase,
  bootEngine,
  runsOnSqlite,
  useSqliteFile,
} from './fixtures/default-database'
import { MailpitHelper, generateTestId } from './fixtures/email'
import { blockNonLocalRequests } from './fixtures/hermetic'
import { childBaseEnv } from './fixtures/inprocess-env'
import { storageSettingsOf } from './fixtures/install-env'
import { annotatePendingIslands } from './fixtures/island'
import { refuseSharedLocalhostPort } from './fixtures/localhost-address'
import { McpTestHelper } from './fixtures/mcp'
import { MockServer, generateMockServerTestId } from './fixtures/mock-server'
import { followServerInNewTabs } from './fixtures/new-tab-goto'
import { OAuthTestHelper } from './fixtures/oauth'
import { startTenantScene, type TenantAppOptions, type TenantScene } from './fixtures/organizations'
import { detachPageFromServer, parkingUrlFor } from './fixtures/page-detach'
import {
  bootPeerServer,
  FIRST_SERVER_RECORD,
  stopPeerServers,
  type RecordedFirstServer,
} from './fixtures/peer-server'
import { startsInReferenceContainer } from './fixtures/reference-machine'
import {
  getTemplateManager,
  startCliServer,
  stopServer,
  stopServerGracefully,
  generateTestDatabaseName,
  clientHostForServerEnv,
  createServerDataDir,
  TEST_SERVER_BIND_HOST,
  type ServerLogBuffer,
} from './fixtures/server'
import { startInProcessServer, type InProcessServerHandle } from './fixtures/server-inprocess'
import { assertReuseCompatible, reuseRefusal, serverReuseKey } from './fixtures/server-reuse'
import {
  exitedBeforeStart,
  PORT_WAIT_TIMEOUT,
  SPAWN_FAILED,
} from './fixtures/server-startup-signatures'
import { pinServerRuntime, resolveServerCommand, sovriumArgv } from './fixtures/spawn-sovrium'
import { announceSqlWrites, mayHaveWritten } from './fixtures/sql-write-notice'
import { StorageTestHelper, generateStorageTestId } from './fixtures/storage'
import { WebhookTestHelper } from './fixtures/webhook'
import type { DatabaseTemplateManager } from './fixtures/database'
import type { FtpDouble, FtpDoubleOptions } from './fixtures/ftp-double'
import type { BootRecord } from './fixtures/server-reuse'
import type { SftpDouble, SftpDoubleOptions } from './fixtures/sftp-double'
import type {
  ServerFixtures,
  StartedServer,
  AuthResult,
  SignUpData,
  SignInData,
  ApiKeyResult,
  ApiKeyCreateData,
  ApiKey,
  TwoFactorSetupResult,
  TwoFactorVerifyResult,
  AdminCreateUserData,
  AdminUserResult,
  ExecuteQueryFn,
} from './fixtures/types'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'

/**
 * Extension fixture types added on top of `ServerFixtures` in this file.
 *
 * Kept inline, beside the fixtures they type, rather than in `specs/fixtures/types.ts`.
 */
type ExtraFixtures = {
  /**
   * Convenience wrapper around `startServerWithSchema` that auto-injects
   * `auth: { strategies: [{ type: 'emailAndPassword' }] }` so Better Auth is
   * mounted at `/api/auth/*`. Use this from any spec that calls
   * `createAuthenticatedAdmin` / `createAuthenticatedUser` /
   * `createAuthenticatedMember` / `createAuthenticatedViewer` — those
   * fixtures fail with 404 if no auth strategy is configured.
   *
   * Existing `auth` config on the schema is preserved: the strategy block
   * is only filled in when `auth` is missing OR when `auth.strategies` is
   * absent. Pass an explicit `auth: { strategies: [] }` to opt out.
   *
   * @example
   * ```typescript
   * test('admin can ban user', async ({
   *   startAuthenticatedServerWithSchema, createAuthenticatedAdmin,
   * }) => {
   *   await startAuthenticatedServerWithSchema({ name: 'app' })
   *   await createAuthenticatedAdmin()
   *   // … auth-protected steps
   * })
   * ```
   */
  readonly startAuthenticatedServerWithSchema: (
    appSchema: AppEncoded,
    options?: Parameters<ServerFixtures['startServerWithSchema']>[1]
  ) => Promise<void>

  /**
   * Start an in-process SFTP server (`ssh2`'s own `Server`) for this test:
   * in-memory trees per account, password and public-key auth, a host key and
   * a client key pair generated per start, every session recorded, one-shot
   * failure hooks. Every double started is stopped when the test ends.
   * Operations, hooks and recording: `specs/fixtures/sftp-double.ts`.
   *
   * Reaching it from the server under test: the double listens on
   * `127.0.0.1`, which the engine's outbound guard refuses by default. The
   * harness lifts that guard for every server it starts
   * (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`, set in `specs/global-setup.ts` and
   * forwarded to spawned servers), which is how the automation specs reach
   * their HTTP doubles, so nothing more is needed. A spec that keeps the
   * guard ON (blank `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` in its env) lets exactly
   * this double through with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS:
   * sftp.allowListEntry`, as the template specs do for their receivers.
   *
   * @example
   * ```typescript
   * test('uploads the export', async ({ startServerWithSchema, sftpDouble }) => {
   *   const sftp = await sftpDouble({ accounts: [{ username: 'ops', password: 'pw' }] })
   *   await startServerWithSchema(appWithSftpStep({
   *     host: sftp.host, port: sftp.port, username: 'ops', password: 'pw',
   *     hostKeyFingerprint: sftp.hostKeyFingerprint,
   *   }))
   *   // … trigger the automation …
   *   await expect.poll(() => sftp.readText('ops', '/exports/today.csv')).toContain('id,name')
   *   expect(sftp.operations('ops').at(-1)).toMatchObject({ op: 'upload', result: 'ok' })
   * })
   * ```
   */
  readonly sftpDouble: (options?: SftpDoubleOptions) => Promise<SftpDouble>

  /**
   * Start an in-process FTP / explicit-FTPS server (written on `node:net` and
   * `node:tls`) for this test: passive mode on one data port, `tls`
   * `off` / `optional` / `required` with a self-signed certificate generated
   * per start, in-memory trees, every session recorded, one-shot failure
   * hooks. Every double started is stopped when the test ends. Commands,
   * hooks and recording: `specs/fixtures/ftp-double.ts`.
   *
   * Reaching it: as for `sftpDouble`, the harness-wide
   * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` already lets the server through. With
   * the guard ON, `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: ftp.allowListEntry`
   * lists both the control and the data port.
   *
   * @example
   * ```typescript
   * test('refuses clear text', async ({ startServerWithSchema, ftpDouble }) => {
   *   const ftp = await ftpDouble({ tls: 'off', accounts: [{ username: 'ops', password: 'pw' }] })
   *   await startServerWithSchema(appWithFtpStep({
   *     host: ftp.host, port: ftp.port, username: 'ops', password: 'pw', secure: true,
   *   }))
   *   // … trigger the automation, read the failed run …
   *   expect(ftp.sessions.flatMap((s) => s.authAttempts)).toEqual([])
   * })
   * ```
   */
  readonly ftpDouble: (options?: FtpDoubleOptions) => Promise<FtpDouble>

  /**
   * Boot an app declaring `auth.organizations` with two customer organisations
   * and everyone a spec needs around them, each signed in on her own requests.
   * Takes the options of `startServerWithSchema`. The cast, what each helper
   * writes and which helpers go through the behaviour under test:
   * `specs/fixtures/organizations.ts`.
   *
   * @example
   * ```typescript
   * const scene = await startTenantApp(app, { databaseEngine: dialect })
   * const { invoices } = await scene.seedMarkers({ invoices: { field: 'number' } })
   * const list = await scene.people.memberA.request.get('/api/tables/invoices/records')
   * expect(await list.text()).not.toContain(invoices.b.marker)
   * ```
   */
  readonly startTenantApp: (app: AppEncoded, options?: TenantAppOptions) => Promise<TenantScene>
}

/**
 * Retry helper for transient failures under CI load when 6 workers make rapid
 * API calls. Always retries transport-level failures (socket hang up,
 * ECONNRESET, ECONNREFUSED). With `retryTimeouts: true` it ALSO retries
 * per-attempt Playwright request timeouts ("Timeout ... exceeded") — enabled
 * only for idempotent GETs (see the `page.request.*` overrides), where a
 * stalled attempt can be safely re-issued after failing fast.
 *
 * Timeouts on mutating methods (POST/PUT/PATCH/DELETE) are NOT retried: the timed-out
 * attempt may still complete server-side (the client only aborts the connection), so a
 * retry would duplicate records and automation side effects. A timeout-retried POST
 * that fires automations would turn a slow-but-passing endpoint into a hard failure
 * while stacking duplicate automation cascades onto the contended server.
 *
 * HTTP status errors (4xx/5xx) are NOT retried — those are real responses.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  {
    retries = 2,
    delayMs = 100,
    retryTimeouts = false,
  }: { retries?: number; delayMs?: number; retryTimeouts?: boolean } = {}
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const isTransient =
        message.includes('socket hang up') ||
        message.includes('ECONNRESET') ||
        message.includes('ECONNREFUSED')
      // Playwright surfaces a per-request timeout as "Timeout Nms exceeded"
      // (also "Request timed out").
      const isTimeout =
        retryTimeouts &&
        (message.includes('Request timed out') ||
          (message.includes('Timeout') && message.includes('exceeded')))
      if ((!isTransient && !isTimeout) || attempt === retries) {
        throw error
      }
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)))
    }
  }
  throw lastError
}

/*
 * No fixture checks a config for undeclared properties: boot decodes strictly, so a
 * spec that sets one fails because `sovrium start` refuses to boot it.
 */

/**
 * Grant a role by direct database update and read it back, throwing when the row
 * does not carry it. The role fixtures fall back to this when the admin API
 * refuses (the first user of an app is no admin yet, so `set-role` answers 404),
 * and an UPDATE that matches no row raises nothing: without the read-back a spec's
 * "admin" could act as a member and still pass.
 */
async function grantRoleInDatabase(
  executeQuery: ExecuteQueryFn,
  isSqlite: boolean,
  userId: string,
  role: string
): Promise<void> {
  const authUserTable = isSqlite ? 'auth_user' : 'auth.user'
  const placeholder = isSqlite ? '?' : '$1'
  await executeQuery(`UPDATE ${authUserTable} SET role = '${role}' WHERE id = ${placeholder}`, [
    userId,
  ])
  const check = await executeQuery(`SELECT role FROM ${authUserTable} WHERE id = ${placeholder}`, [
    userId,
  ])
  const granted = check.rows[0]?.role
  if (granted !== role) {
    throw new Error(
      `Granting role '${role}' to user ${userId} did not take: the row reads ${JSON.stringify(granted)}.`
    )
  }
}

/**
 * Playwright test fixtures with CLI server, database isolation, and auth helpers
 *
 * Features:
 * - Automatic server lifecycle: starts server with app schema, cleans up on test end
 * - Database isolation: each test gets a fresh database cloned from template
 * - Request auto-configuration: page.request methods auto-prepend serverUrl
 * - Auth fixtures: signUp, signIn, createAuthenticatedUser with session management
 * - Email testing: integrated Mailpit for email verification
 * - Analytics mocking: blocks external analytics to prevent flakiness
 *
 * Sign-up policy: `startServerWithSchema` boots a config that declares `auth`
 * without `allowSignUp` with `allowSignUp: true`, so the sign-up-based auth
 * fixtures never depend on the engine's registration default. An explicit
 * `allowSignUp` always wins, and `startServerWithSchema(schema, { authPolicy:
 * 'engine' })` boots the config as written for the specs that test that
 * default. What, why and the config-file helpers it does not reach:
 * `./fixtures/auth-policy.ts`.
 *
 * @example Basic usage
 * ```typescript
 * import { test, expect } from '@/specs/fixtures'
 *
 * test('should display home page', async ({ startServerWithSchema, page }) => {
 *   await startServerWithSchema({ name: 'my-app', tables: [...] })
 *   await page.goto('/')
 *   await expect(page).toHaveTitle(/My App/)
 * })
 * ```
 *
 * @example With authentication
 * ```typescript
 * test('should access protected route', async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
 *   await startServerWithSchema({ name: 'my-app', tables: [...] })
 *   await createAuthenticatedUser({ email: 'test@example.com', password: 'test123', name: 'Test' })
 *   await page.goto('/dashboard')
 *   await expect(page.getByText('Welcome')).toBeVisible()
 * })
 * ```
 *
 * @example With database queries
 * ```typescript
 * test('should insert data', async ({ startServerWithSchema, executeQuery }) => {
 *   await startServerWithSchema({ name: 'my-app', tables: [...] })
 *   await executeQuery("INSERT INTO users (name) VALUES ('Alice')")
 *   const result = await executeQuery("SELECT * FROM users")
 *   expect(result.rows).toHaveLength(1)
 * })
 * ```
 *
 * Notes:
 * - Analytics mocking is enabled by default (Google, Plausible, Matomo, etc.)
 *   - Prevents flakiness from external script loading
 *   - Disable with: test.use({ mockAnalytics: false })
 * - Server and database are automatically cleaned up after test completion
 * - Configures baseURL for relative navigation with page.goto('/')
 */
export const test = base.extend<ServerFixtures & ExtraFixtures>({
  // Server boot mode. Defaults to a spawned child process; a file opts in with
  // `test.use({ serverMode: 'inprocess' })`. See the `serverMode` doc on ServerFixtures
  // for the exclusion list.
  serverMode: ['spawn', { option: true }],

  // What runs a SPAWNED Sovrium: `'auto'` (the compiled binary when
  // SOVRIUM_E2E_BINARY names a fresh one, else source) or `'source'`. A file
  // whose subject only exists from source pins it with
  // `test.use({ serverRuntime: 'source' })`. See the doc on ServerFixtures.
  serverRuntime: ['auto', { option: true }],

  // Applies `serverRuntime` to the helpers that are plain functions rather than
  // fixtures (`captureCliCommand`, `startCliWithConfigFile`, …): they cannot
  // read a test option, so the pin is set for the test and undone after it.
  serverRuntimePin: [
    async ({ serverRuntime }, use) => {
      const undo = pinServerRuntime(serverRuntime)
      await use()
      undo()
    },
    { auto: true },
  ],

  // Browser locale fixture: allows tests to specify a locale (e.g., 'fr-FR')
  browserLocale: [undefined, { option: true }],

  // Analytics mocking fixture: automatically mocks external analytics providers
  // Enabled by default to prevent flakiness from external script loading
  mockAnalytics: [true, { option: true }],

  // Override context to use browserLocale if specified.
  //
  // TRAP — this override bypasses Playwright's context factory. `browser.newContext()`
  // builds a context from ONLY the options passed here, so every context-level `use:`
  // option configured in playwright.config.ts is silently dropped:
  //   - `video` / `recordVideo` (why `video` is not declared in the config)
  //   - the `...devices['Desktop Chrome']` spread — viewport, userAgent, deviceScaleFactor,
  //     and `screen` (forwarded from device descriptors since Playwright 1.64, so media
  //     queries and `window.screen` would see the emulated screen; here they never do)
  //   - `baseURL`, `colorScheme`, `timezoneId`, `storageState`, `locale` itself
  // `viewport` only LOOKS like it survives: Playwright's own default is also 1280x720,
  // so the dropped device viewport happens to coincide with the fallback.
  //
  // The practical consequence for spec authors: `test.use({ viewport })`,
  // `test.use({ colorScheme })`, `test.use({ timezoneId })` and `test.use({ storageState })`
  // are IGNORED today. They will not error — they will just do nothing.
  //
  // The replacement would be to delete this override entirely and express `browserLocale` through
  // Playwright's public `locale` option fixture —
  //   locale: [async ({ browserLocale }, use) => use(browserLocale ?? 'en-US'), { option: true }]
  // — or migrate the ~5 `test.use({ browserLocale })` sites in `specs/internationalization/*` to
  // `test.use({ locale })` and drop `browserLocale` altogether. It needs the snapshots
  // regenerated (docs/architecture/testing-strategy/19-per-platform-snapshots.md): making the
  // default an explicit 'en-US' changes what a page shows on any non-English machine, where the
  // contexts inherit the OS locale.
  context: async ({ browser, browserLocale }, use) => {
    const context = await browser.newContext(browserLocale ? { locale: browserLocale } : {})
    await use(context)
    await context.close()
  },

  // Override page to mock analytics providers if mockAnalytics is enabled
  page: async ({ page, mockAnalytics }, use, testInfo) => {
    // Hermetic E2E safety net — registered FIRST so it runs LAST (Playwright runs
    // page.route handlers last-registered-first). E2E tests run against a local server;
    // the test app, MinIO, and the AI / webhook / mock-server stubs are all on
    // localhost. No browser request should reach the real internet, and a machine may
    // block egress: an unreachable host SSR-rendered as <link rel="stylesheet"> or a
    // classic <script> stalls DOMContentLoaded and hangs page.goto. Abort every
    // non-local request so such resources fail fast instead of hanging. The predicate
    // is shared with the browser-wide guard the template specs run on
    // (`specs/fixtures/hermetic.ts`).
    await blockNonLocalRequests(page)

    if (mockAnalytics) {
      // Mock common analytics providers to prevent flakiness. Registered AFTER
      // the safety net above, so these run BEFORE it (last-registered-first)
      // and still return empty-200 for analytics hosts.
      // Returns empty 200 responses - we're testing DOM rendering, not actual analytics
      await page.route('**/plausible.io/**', (route) => route.fulfill({ status: 200, body: '' }))
      await page.route('**/googletagmanager.com/**', (route) =>
        route.fulfill({ status: 200, body: '' })
      )
      await page.route('**/google-analytics.com/**', (route) =>
        route.fulfill({ status: 200, body: '' })
      )
      await page.route('**/posthog.com/**', (route) => route.fulfill({ status: 200, body: '' }))
      await page.route('**/matomo.org/**', (route) => route.fulfill({ status: 200, body: '' }))
      await page.route('**/usefathom.com/**', (route) => route.fulfill({ status: 200, body: '' }))
      await page.route('**/mixpanel.com/**', (route) => route.fulfill({ status: 200, body: '' }))
    }

    await use(page)

    // A failed test whose page still holds an island that never mounted gets an
    // `unmounted-islands` annotation naming it. Only this fixture's page is read:
    // a page a spec opens itself with `context.newPage()` is out of reach here.
    if (testInfo.status !== testInfo.expectedStatus && !page.isClosed()) {
      try {
        await annotatePendingIslands(page, testInfo)
      } catch {
        // Deliberately swallowed: the page may have crashed, navigated away or
        // been closed mid-read, and this is a diagnostic. Letting its error
        // escape the teardown would bury the spec's own failure under it.
      }
    }
  },

  // Request fixture: Alias to page.request for convenience
  // This provides the same APIRequestContext as page.request but as a standalone fixture
  // Automatically configured with serverUrl and authentication after startServerWithSchema
  // The actual URL resolution is handled by page.request overrides in startServerWithSchema
  request: async ({ page }, use) => {
    await use(page.request)
  },

  // Captured stdout+stderr of every server spawned during this test. Depends on
  // `startServerWithSchema` purely for ORDERING: that fixture owns the buffer
  // array and publishes it on `testInfo`, so it has to be set up first. The
  // returned accessor reads the array by reference, which is what lets a
  // `serverOutput()` call see a server booted after this fixture was resolved.
  serverOutput: async ({ startServerWithSchema, serverMode }, use, testInfo) => {
    void startServerWithSchema
    await use(() => {
      // The CURRENT server decides, not the file: an in-process file may boot
      // one step with `mode: 'spawn'` precisely to read that step's output.
      const current = (testInfo as any)._currentServerMode as 'spawn' | 'inprocess' | undefined
      if ((current ?? serverMode) === 'inprocess') {
        throw new Error(
          'serverOutput() needs a spawned server: an in-process server writes to the worker, ' +
            "not to a child's stdout. Boot the step that prints the line with " +
            "`startServerWithSchema(schema, { mode: 'spawn' })` and read serverOutput() after " +
            'it, or assert the behaviour through a channel that exists in both modes. ' +
            'Answering an empty string here would silently pass every absence assertion.'
        )
      }
      const buffers = ((testInfo as any)._spawnedLogBuffers ?? []) as readonly ServerLogBuffer[]
      return buffers.map((buffer) => buffer.text()).join('')
    })
  },

  // Server fixture: Start server with custom schema and optional database
  startServerWithSchema: async (
    { page, storage, ai, serverMode, serverRuntime },
    use,
    testInfo
  ) => {
    let serverProcess: ChildProcess | null = null
    // In-process server handle, set only while the live server is in-process
    // (the file's `serverMode`, or a call's `mode`). Mutually exclusive with
    // `serverProcess`: a replacement of either kind clears the other.
    //
    // Held in a HOLDER OBJECT rather than a bare `let`: the only assignment is
    // inside the `use()` callback, so TypeScript narrows the outer binding to
    // `null` and the teardown check collapses to `never`. A property read is
    // not narrowed that way.
    const inProcess: {
      current: InProcessServerHandle | null
      restores: ReadonlyArray<() => void>
    } = { current: null, restores: [] }
    let serverUrl = ''
    let testDbName: string | null = null
    // SQLite test file path (set only when a spec opts into the sqlite engine).
    // Tracked separately from `testDbName` so teardown deletes the right thing.
    let sqliteDbPath: string | null = null
    // Databases a `freshDatabase` boot moved away from. Dropped at teardown,
    // after every server has stopped, never while one may still hold them.
    const retiredDbNames: string[] = []
    const retiredSqlitePaths: string[] = []
    // The test's install directory (`SOVRIUM_DATA_DIR`): minted on the first
    // boot, shared by every later one, retired by `freshDatabase` with the
    // database it belongs to — see `createServerDataDir`. Removed at teardown.
    const dataDirs: { current: string | null; retired: string[] } = { current: null, retired: [] }
    // Track every server spawned during this test (a single test may restart
    // the server multiple times — see schedule REGRESSION step -013). On
    // failure, each buffer is attached to the Playwright report so the test
    // author can see WHICH server instance produced which log line.
    const spawnedLogBuffers: ServerLogBuffer[] = []
    // Published for the `serverOutput` fixture, which cannot reach this
    // closure directly. Same channel `_serverUrl` already travels on; the
    // array is shared by reference, so a server spawned later is visible.
    ;(testInfo as any)._spawnedLogBuffers = spawnedLogBuffers
    // The last successful boot, for `reuseIfSame`. A holder for the same
    // narrowing reason as `inProcess` above.
    const reuse: { last: BootRecord | undefined } = { last: undefined }
    // What the last successful boot reported, for the caller and for a
    // `reuseIfSame` call that keeps it (`StartedServer`).
    const started: { last: StartedServer | undefined } = { last: undefined }

    // Provide function to start server with custom schema
    await use(async (callerSchema, options) => {
      // "Built with Sovrium" badge: default-injected OFF for spec-started
      // servers so the platform-wide default-ON badge doesn't churn the
      // existing ARIA/visual baselines across the suite. The caller's config
      // is spread AFTER the default, so a spec opts back in with an explicit
      // `badge: true` (the badge's own spec file owns default-ON coverage).
      // Mirrors the merge-style precedent of startAuthenticatedServerWithSchema.
      //
      // Sign-up: a config declaring `auth` without `allowSignUp` boots with
      // `allowSignUp: true`, so the `signUp` / `createAuthenticated*` fixtures
      // keep working whatever the engine's default is. An explicit key always
      // wins; `{ authPolicy: 'engine' }` boots the config as written, for the
      // specs that test the default. Rationale: `./fixtures/auth-policy`.
      const appSchema = applyHarnessAuthPolicy(
        { badge: false, ...callerSchema } as AppEncoded,
        options?.authPolicy
      )

      // Per-call boot mode: the file's `serverMode` unless this call overrides
      // it. Both kinds of server may coexist across one test's calls; the
      // replacement and teardown below stop whichever is running.
      const mode = options?.mode ?? serverMode

      // `reuseIfSame`: hand back the running server when this call would boot
      // an identical one. Opt-in only — see `./fixtures/server-reuse`.
      if (options?.reuseIfSame) assertReuseCompatible(options)
      const bootKey = serverReuseKey({
        schema: appSchema,
        options: options as Readonly<Record<string, unknown>> | undefined,
        runtime:
          mode === 'inprocess'
            ? 'inprocess'
            : resolveServerCommand({ runtime: serverRuntime }).join(' '),
      })
      if (options?.reuseIfSame) {
        const exited =
          serverProcess !== null &&
          (serverProcess.exitCode !== null || serverProcess.signalCode !== null)
        const refusal = reuseRefusal(
          reuse.last && { ...reuse.last, invalidated: reuse.last.invalidated || exited },
          bootKey
        )
        testInfo.annotations.push({
          type: 'server-reuse',
          description: refusal === undefined ? 'reused the running server' : `booted: ${refusal}`,
        })
        if (refusal === undefined && started.last !== undefined) return started.last
      }

      let databaseUrl: string | undefined = undefined
      let sqlitePath: string | undefined = undefined

      // A fixture engine started before any server (a desktop engine, a
      // reloadable server) lent the test its database (`./fixtures/database-loan`);
      // a server takes it back, so its own database is the one `executeQuery`
      // and the auth helpers reach.
      releaseDatabase(testInfo)

      // Engine marker reset. `executeQuery` dispatches on `_databaseEngine`, which the
      // SQLite branch below SETS: left standing, a test that booted SQLite and then
      // booted Postgres would keep querying the leftover .db file (`no such table:
      // information_schema.table_constraints`). An EXPLICIT Postgres boot clears it,
      // which is what lets a single test pin the same migration on both engines (the
      // schema-evolution regressions). No-op for the existing Postgres-only specs: the
      // marker is already unset.
      if (options?.databaseEngine === 'postgres') {
        ;(testInfo as any)._databaseEngine = undefined
      }

      // `freshDatabase`: forget every database this test has used so far, so
      // the provisioning below allocates a new one. The old ones are kept in
      // `retired*` and dropped at teardown, once no server holds them.
      if (options?.freshDatabase) {
        if (options.rawDatabaseUrl !== undefined || options.database?.url) {
          throw new Error(
            'freshDatabase cannot be combined with rawDatabaseUrl or database.url: the caller owns that database'
          )
        }
        if (testDbName) retiredDbNames.push(testDbName)
        if (sqliteDbPath) retiredSqlitePaths.push(sqliteDbPath)
        if (dataDirs.current) dataDirs.retired.push(dataDirs.current)
        testDbName = null
        sqliteDbPath = null
        dataDirs.current = null
        delete (testInfo as any)._testDatabaseName
        delete (testInfo as any)._sqliteDbPath
        delete (testInfo as any)._noDbSqlitePath
        if (options.databaseEngine !== 'sqlite') {
          ;(testInfo as any)._databaseEngine = undefined
        }
        await page.context().clearCookies()
      }

      // The engine this boot names, else the default one (`./fixtures/default-database`).
      const databaseEngine = bootEngine(testInfo, options)

      // Raw DATABASE_URL override: emitted verbatim by `startCliServer`,
      // bypassing all engine provisioning (no template clone, no per-test .db
      // allocation). This drives the full DATABASE_URL scheme grammar —
      // `file:`/`sqlite:`/`sqlite://`/`:memory:` plus the unknown-scheme and
      // bare-path rejection cases (which surface as a deterministic boot
      // failure that rejects this promise). `executeQuery` is NOT routed here
      // because the URL may be `:memory:` (unobservable across processes) — the
      // scheme-grammar specs assert via HTTP / the filesystem instead.
      if (options?.rawDatabaseUrl !== undefined) {
        // Intentionally leave databaseUrl/sqlitePath unset; the raw value is
        // threaded through to startCliServer below.
      } else if (databaseEngine === 'sqlite') {
        const existingSqlitePath = (testInfo as any)._sqliteDbPath
        sqlitePath =
          (existingSqlitePath as string | undefined) ??
          options?.sqlitePath ??
          generateSqliteFilePath(testInfo)
        sqliteDbPath = sqlitePath
        ;(testInfo as any)._sqliteDbPath = sqlitePath
        ;(testInfo as any)._databaseEngine = 'sqlite'
      } else if (options?.database?.url) {
        // Use custom database URL if provided
        databaseUrl = options.database.url
      } else if (options?.useDatabase !== false) {
        // Enable database by default (can be disabled with useDatabase: false)
        // Check if database was already initialized by executeQuery
        const existingDbName = (testInfo as any)._testDatabaseName
        if (existingDbName) {
          // Database already created by executeQuery - reuse it
          testDbName = existingDbName as string
          const connectionUrl = process.env.TEST_DATABASE_CONTAINER_URL
          if (!connectionUrl) {
            throw new Error('Database container not initialized')
          }
          // Construct the database URL from the existing database name
          const url = new URL(connectionUrl)
          const pathParts = url.pathname.split('/')
          pathParts[1] = existingDbName as string
          url.pathname = pathParts.join('/')
          databaseUrl = url.toString()
        } else {
          // Database not yet created - create it now
          const templateManager = await getTemplateManager()
          testDbName = generateTestDatabaseName(testInfo)
          databaseUrl = await templateManager.duplicateTemplate(testDbName)
          // Store database name for executeQuery fixture to use
          ;(testInfo as any)._testDatabaseName = testDbName
        }
      } else {
        // `useDatabase: false` — the spec doesn't query a database, but the
        // server STILL runs SQLite migrations unconditionally on boot. Without
        // an explicit file: DATABASE_URL it falls through to the default
        // `./database.db` (relative to cwd), so every parallel test worker
        // collides on the same file and serialised migrations race
        // (`SQLiteError: database is locked` and downstream Drizzle errors).
        // Allocate an isolated per-test SQLite file so workers never share
        // state. Reuse the same path across server restarts within a single
        // test (the schema-init step is idempotent against an already-migrated
        // file). The path is NOT recorded on testInfo._sqliteDbPath because
        // `executeQuery` must continue to throw — the spec opted out of DB
        // access deliberately.
        const existingNoDbSqlitePath = (testInfo as any)._noDbSqlitePath
        sqlitePath =
          (existingNoDbSqlitePath as string | undefined) ?? generateSqliteFilePath(testInfo)
        sqliteDbPath = sqlitePath
        ;(testInfo as any)._noDbSqlitePath = sqlitePath
      }

      // Save previous server reference to stop only after new one starts successfully.
      // This prevents ECONNREFUSED when a new server fails to start (e.g., invalid schema)
      // because the old server remains available for subsequent test steps.
      let previousServerProcess = serverProcess
      let previousInProcessServer = inProcess.current
      // The page leaves the outgoing server BEFORE that server stops, so no
      // script of the old document can navigate on its own once the server is
      // gone and abort the test's next `page.goto` — see ./fixtures/page-detach.
      // Parked on the replacement's health document when it is already up, so
      // the page keeps a real origin; `about:blank` only when it is not.
      const previousServerUrl = serverUrl
      const detachFromPrevious = async (nextServerUrl?: string): Promise<void> => {
        if (previousServerProcess || previousInProcessServer) {
          await detachPageFromServer(page, previousServerUrl, parkingUrlFor(nextServerUrl))
        }
      }

      // `stopPreviousFirst`: a REBOOT of the same app on the same database. The
      // default order above keeps the old server alive until the new one is
      // up, which is right for a config swap but wrong for a restart whose
      // boot does work against the shared database: for the overlap two
      // servers share it, each with its schedulers armed. Stopping first gives
      // up the old server as a fallback, which a restart test does not need.
      // It is a GRACEFUL stop the spec asked for: the exit is waited for, so
      // the new boot finds what the stop left, never a stop cut half-way.
      const parked = { onBlank: false }
      if (options?.stopPreviousFirst) {
        parked.onBlank = page.url() !== 'about:blank'
        await detachFromPrevious()
        parked.onBlank = parked.onBlank && page.url() === 'about:blank'
        if (previousInProcessServer) await previousInProcessServer.stop()
        if (previousServerProcess) await stopServerGracefully(previousServerProcess)
        previousInProcessServer = null
        previousServerProcess = null
        inProcess.current = null
        serverProcess = null
        reuse.last = undefined
      }

      // IN-PROCESS replacing in-process: the overlap is not a fallback. Both
      // servers share this worker's process-global database client and
      // `process.env`, and the replacement's boot calls `resetDbCache` and
      // writes its own `DATABASE_URL` before the outgoing server stops. For
      // that whole boot a page still showing the outgoing server's document
      // has its islands' record fetches answered from the NEW database —
      // `relation "<table>" does not exist`, a 500 nothing asserts on, retried
      // by the island for seconds. Leave the outgoing document before the boot
      // starts, exactly as `stopPreviousFirst` does, and park on the
      // replacement once it is up (`parked.onBlank` below).
      //
      // The outgoing server itself stays up for that boot, on purpose: a
      // replacement that is refused leaves it serving. Its background work
      // therefore meets the retired client once. On PostgreSQL its presence
      // word and its write-listener heartbeat, which hold the pool of their
      // own boot, each log one `Connection closed` (`[server-presence] this
      // server could not say it is there`, `[foreign-writes] a heartbeat could
      // not be sent`) before the server is stopped below. Both lines are the
      // trace of this overlap, not a leak: the stop disposes the server's
      // runtime, which ends both loops and closes its listener connection, and
      // a server that cannot speak is not heard by its replacement. A step that
      // must not overlap at all boots with `stopPreviousFirst`.
      if (mode === 'inprocess' && previousInProcessServer && !options?.stopPreviousFirst) {
        parked.onBlank = page.url() !== 'about:blank'
        await detachFromPrevious()
        parked.onBlank = parked.onBlank && page.url() === 'about:blank'
      }

      // A spec that names its own `SOVRIUM_DATA_DIR` keeps it; every other boot
      // runs on the test's private one, never the checkout's `.sovrium/`.
      const dataDir =
        options?.env?.SOVRIUM_DATA_DIR === undefined
          ? (dataDirs.current ??= await createServerDataDir())
          : null

      // IN-PROCESS MODE. Same arguments, same `buildServerEnv`, no child
      // process — see specs/fixtures/server-inprocess.ts for what it trades
      // away. Everything below this branch (baseURL wiring, goto/request
      // overrides) is SHARED: it keys off `serverUrl`, and its crash checks are
      // already null-safe on `serverProcess`, which stays null in this mode.
      if (mode === 'inprocess') {
        const started = await startInProcessServer(
          appSchema,
          databaseUrl,
          options?.adminBootstrap,
          options?.rateLimitWindowSeconds,
          {
            useAi: options?.useAi,
            useStorage: options?.useStorage,
            env: options?.env,
            storage,
            ai,
            ...(options?.knowledgeFiles ? { knowledgeFiles: options.knowledgeFiles } : {}),
            ...(sqlitePath ? { sqlitePath } : {}),
            ...(options?.rawDatabaseUrl !== undefined
              ? { rawDatabaseUrl: options.rawDatabaseUrl }
              : {}),
            ...(dataDir ? { dataDir } : {}),
          }
        )
        // Same ordering guarantee as the spawned path: the new server is up
        // before the old one goes down, so a restart mid-test never leaves the
        // spec pointing at a dead port. The outgoing server may be a child
        // process when the previous call booted with `mode: 'spawn'`.
        await detachFromPrevious(started.url)
        if (previousInProcessServer) await previousInProcessServer.stop()
        if (previousServerProcess) {
          await stopServer(previousServerProcess)
          serverProcess = null
        }
        inProcess.current = started
        // Keep EVERY boot's snapshot, and unwind them last-first at teardown.
        //
        // A snapshot records only the keys ITS boot wrote, so the first one — the
        // pristine env — is blind to a key a later boot introduces. Keeping it alone
        // would leave `SOVRIUM_CONTENT_DIR` set by a second boot standing for the rest
        // of the worker's life, and the next spec in that worker would resolve every
        // relative `contentDir` against another test's fixture directory, in a
        // multi-file run only.
        //
        // Unwinding in reverse restores each key to its value as of just before
        // the boot that changed it, so the last write to land is the pristine
        // one — deleting a key that never existed before this test.
        inProcess.restores = [...inProcess.restores, started.restoreEnv]
        serverUrl = started.url
      } else {
        // SMTP, AI, and Storage are automatically configured via environment variables
        // (configured in startCliServer - no need to pass config in schema)
        // Note: We start the new server BEFORE stopping the old one. If the new server
        // fails (e.g., invalid schema), the old server keeps running so subsequent
        // test steps don't get ECONNREFUSED.
        const server = await startCliServer(
          appSchema,
          databaseUrl,
          options?.adminBootstrap,
          options?.rateLimitWindowSeconds,
          {
            useAi: options?.useAi,
            useStorage: options?.useStorage,
            env: options?.env,
            storage, // Real per-test fixture — single source of truth for testId/bucket
            ai, // Real per-test fixture — shares testId for AI mock server isolation
            // AI RAG document knowledge: files seeded into AI_KNOWLEDGE_DIR
            // before server start so the startup knowledge sync ingests them.
            ...(options?.knowledgeFiles ? { knowledgeFiles: options.knowledgeFiles } : {}),
            // SQLite engine: pass the per-test .db path; startCliServer wires it
            // as DATABASE_URL=file:<path> (single scheme-discriminated var).
            ...(sqlitePath ? { sqlitePath } : {}),
            // Raw DATABASE_URL override (highest precedence in startCliServer):
            // emitted verbatim for the scheme-grammar + rejection specs.
            ...(options?.rawDatabaseUrl !== undefined
              ? { rawDatabaseUrl: options.rawDatabaseUrl }
              : {}),
            // Server-start budget override for boot-heavy specs (e.g. runTypescript
            // validation). Threaded to waitForServerPort; default unchanged when unset.
            ...(options?.serverStartMaxAttempts !== undefined
              ? { serverStartMaxAttempts: options.serverStartMaxAttempts }
              : {}),
            ...(dataDir ? { dataDir } : {}),
            runtime: serverRuntime,
          }
        )
        // New server started successfully — stop the old one, whichever kind
        // it is (the previous call may have booted in-process).
        await detachFromPrevious(server.url)
        if (previousServerProcess) {
          await stopServer(previousServerProcess)
        }
        if (previousInProcessServer) {
          await previousInProcessServer.stop()
          inProcess.current = null
        }
        serverProcess = server.process
        serverUrl = server.url
        spawnedLogBuffers.push(server.logBuffer)
      }

      // Store serverUrl in testInfo for request fixture to access
      ;(testInfo as any)._serverUrl = serverUrl
      // The origin a browser on this server's app is on: its declared
      // `BASE_URL`'s, else its own address's. Per boot, so a restart with other
      // env moves it (`./fixtures/auth-origin`).
      const browserOrigin = browserOriginOf(serverUrl, options?.env)
      ;(testInfo as any)._browserOrigin = browserOrigin
      // The app this server runs, beside its URL: `signUp` reads its
      // `connections` to seed per-user OAuth2 tokens (`./fixtures/connection-token-seed`).
      ;(testInfo as any)._appSchema = appSchema
      // ...and the harness-only seeding instructions this boot was given
      // (`connectionTokenSeed`): which connections' tokens start expired.
      ;(testInfo as any)._connectionTokenSeed = options?.connectionTokenSeed
      // ...and the root secret it encrypts tokens with, when this boot overrode
      // the harness-wide one, so the seeded envelopes stay readable by it.
      ;(testInfo as any)._serverEncryptionKey = options?.env?.SOVRIUM_ENCRYPTION_KEY
      // A `stopPreviousFirst` boot parked the page on `about:blank`, having no
      // replacement to park it on yet; move it to the one now up, so the page
      // holds a real origin again like after any other re-boot.
      if (parked.onBlank && page.url() === 'about:blank') {
        await page.goto(parkingUrlFor(serverUrl), { waitUntil: 'commit' })
      }
      // Read by `serverOutput`, which refuses while the live server is in-process.
      ;(testInfo as any)._currentServerMode = mode
      reuse.last = { key: bootKey, invalidated: false }

      // Set baseURL for page assertions (toHaveURL with relative paths)
      // This needs to be done by navigating with baseURL or by creating a new page with baseURL
      // Since we can't modify the context after creation, we'll override the page object
      // @ts-expect-error - We need to set baseURL for relative URL assertions
      page._browserContext._options.baseURL = serverUrl

      // Override page.goto to prepend baseURL for relative paths
      // Also adds server crash detection and a single retry for transient connection issues
      followServerInNewTabs(page, serverUrl)
      const originalGoto = page.goto.bind(page)
      page.goto = async (url: string, options?: Parameters<typeof page.goto>[1]) => {
        const fullUrl = url.startsWith('/') ? `${serverUrl}${url}` : url

        // Fast-fail if server already crashed
        if (serverProcess && serverProcess.exitCode !== null) {
          throw new Error(
            `Server process exited (code ${serverProcess.exitCode}) before navigating to ${url}`
          )
        }

        try {
          return await originalGoto(fullUrl, options)
        } catch (error) {
          // On connection refused, check if server crashed and retry once
          if (error instanceof Error && error.message.includes('ERR_CONNECTION_REFUSED')) {
            if (serverProcess && serverProcess.exitCode !== null) {
              throw new Error(
                `Server crashed (exit code ${serverProcess.exitCode}) — navigation to ${url} failed`,
                { cause: error }
              )
            }
            // Server might be temporarily unresponsive — retry after brief pause
            await new Promise((resolve) => setTimeout(resolve, 1000))
            return await originalGoto(fullUrl, options)
          }
          throw error
        }
      }

      // Override page.request methods to prepend serverUrl for relative paths.
      // Each override also wraps the underlying call in withRetry so transport-level
      // failures (socket hang up, ECONNRESET) from the app server under 6-worker CI
      // load do not fail individual test steps. HTTP status errors (4xx/5xx) are
      // NOT retried — only transport failures that indicate the request never made
      // it to the server or the connection was interrupted mid-response.
      const originalPost = page.request.post.bind(page.request)
      const originalGet = page.request.get.bind(page.request)
      const originalPut = page.request.put.bind(page.request)

      const originalDelete = page.request.delete.bind(page.request)
      const originalPatch = page.request.patch.bind(page.request)

      // Default: don't follow redirects. OAuth-flow specs (and any other
      // spec asserting a 3xx status) expect to observe the immediate
      // redirect response, not the final 200 after the chain has been
      // walked. Playwright's APIRequestContext follows up to 20 redirects
      // by default, which makes `/api/connections/:name/authorize` (which
      // 302s to a real provider URL like accounts.google.com) appear to
      // return 200. Override the default here so callers that DO want
      // redirect-following can pass `maxRedirects: 20` explicitly.
      const noFollowDefault = { maxRedirects: 0 } as const
      const mergeOptions = <T extends { maxRedirects?: number; timeout?: number } | undefined>(
        options: T
      ): T => {
        return { ...noFollowDefault, ...(options ?? {}) } as T
      }
      // GET-only: bound a single stalled attempt so withRetry can re-issue it
      // instead of burning the full 30s APIRequestContext timeout (a flaky
      // 30s-timeout failure under 6-worker CI load). Safe because GETs are
      // idempotent. Only injected when the caller did NOT specify a timeout,
      // so explicit per-call timeouts are always respected. Worst case stays
      // ~3 × 10s. Mutating methods keep Playwright's default timeout and are
      // NEVER timeout-retried (see withRetry doc).
      const getAttemptTimeoutMs = 10_000
      const mergeGetOptions = <T extends { maxRedirects?: number; timeout?: number } | undefined>(
        options: T
      ): T => {
        const merged = { ...noFollowDefault, ...(options ?? {}) } as NonNullable<T>
        if (merged.timeout === undefined) {
          merged.timeout = getAttemptTimeoutMs
        }
        return merged as T
      }

      page.request.post = (urlOrRequest, options?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        const sent =
          typeof fullUrl === 'string'
            ? withBrowserOriginOnAuthPost(fullUrl, options, {
                url: serverUrl,
                origin: browserOrigin,
              })
            : options
        return withRetry(() => originalPost(fullUrl, mergeOptions(sent)))
      }

      page.request.get = (urlOrRequest, options?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        return withRetry(() => originalGet(fullUrl, mergeGetOptions(options)), {
          retryTimeouts: true,
        })
      }

      page.request.put = (urlOrRequest, options?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        return withRetry(() => originalPut(fullUrl, mergeOptions(options)))
      }

      page.request.delete = (urlOrRequest, options?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        return withRetry(() => originalDelete(fullUrl, mergeOptions(options)))
      }

      page.request.patch = (urlOrRequest, options?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        return withRetry(() => originalPatch(fullUrl, mergeOptions(options)))
      }

      // Report the database, install and storage the server got, with the precedence
      // `buildServerEnv` applies: `env` wins, then `rawDatabaseUrl` (when
      // non-empty), then the SQLite file, then the Postgres clone.
      started.last = {
        url: serverUrl,
        databaseUrl:
          options?.env?.DATABASE_URL ??
          (options?.rawDatabaseUrl
            ? options.rawDatabaseUrl
            : sqlitePath
              ? `file:${sqlitePath}`
              : databaseUrl),
        dataDir: options?.env?.SOVRIUM_DATA_DIR ?? dataDir ?? undefined,
        storageEnv: storageSettingsOf(
          options?.useStorage !== false ? storage.getEnv() : undefined,
          options?.env
        ),
        // The spawned process IS the server, except through the reference
        // machine's exec shim; in-process there is no process of its own.
        pid: startsInReferenceContainer() ? undefined : (serverProcess?.pid ?? undefined),
      }
      // What a peer server stands beside (`startPeerServer`): the app, the
      // database and the boot env of the server now current.
      const firstServerRecord: RecordedFirstServer = {
        app: appSchema,
        databaseUrl: started.last.databaseUrl,
        env: options?.env,
        useAi: options?.useAi,
        useStorage: options?.useStorage,
      }
      ;(testInfo as any)[FIRST_SERVER_RECORD] = firstServerRecord
      return started.last
    })

    // On failure, attach captured server logs to the Playwright report so the
    // actual server-side stack trace (from in-process action handlers, route
    // crashes, etc.) is visible in `test-results/.../error-context.md` instead
    // of being silently dropped when waitForServerPort removes its listeners.
    // We attach BEFORE stopping the server so any final-flush stderr from a
    // SIGTERM-driven shutdown also lands in the buffer.
    if (testInfo.status !== testInfo.expectedStatus) {
      for (let i = 0; i < spawnedLogBuffers.length; i++) {
        const buffer = spawnedLogBuffers[i]
        if (buffer === undefined || buffer.isEmpty()) continue
        await testInfo.attach(`server-${i + 1}-logs.txt`, {
          body: buffer.format(),
          contentType: 'text/plain',
        })
      }
    }

    // Cleanup after test
    if (serverProcess) {
      await stopServer(serverProcess)
    }
    // In-process mode: stop the server and restore the worker's env. MUST run
    // before the database is dropped below, for the same reason the spawned
    // path stops its child first — a live server still holding connections
    // makes `DROP DATABASE` fail with "other users connected".
    if (inProcess.current) {
      await inProcess.current.stop()
    }
    // Restore the worker's env after the last server has stopped, unwinding the
    // boots last-first so the pristine snapshot has the final word.
    for (const restore of [...inProcess.restores].reverse()) restore()
    // Drop test database(s) to reclaim resources — the current one and every
    // one a `freshDatabase` boot retired.
    const dbNamesToDrop = [...retiredDbNames, ...(testDbName ? [testDbName] : [])]
    if (dbNamesToDrop.length > 0) {
      const templateManager = await getTemplateManager()
      for (const name of new Set(dbNamesToDrop)) {
        await templateManager.dropTestDatabase(name)
      }
    }
    // Delete the per-test SQLite file(s) (and WAL/SHM sidecars) if the spec
    // ran in sqlite mode. Done after the server is stopped so no process holds
    // the file open.
    for (const path of new Set([...retiredSqlitePaths, ...(sqliteDbPath ? [sqliteDbPath] : [])])) {
      await new SqliteTestManager(path).dropTestDatabase()
    }
    for (const dir of [...dataDirs.retired, ...(dataDirs.current ? [dataDirs.current] : [])]) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  },

  // A second server process beside the current one, on its PostgreSQL database
  // (`./fixtures/peer-server`). Depends on `startServerWithSchema` for ORDERING
  // as much as for the record it reads: Playwright tears fixtures down in the
  // reverse of their setup, so every peer is stopped before the first server
  // stops and before its database is dropped (`DROP DATABASE` refuses while a
  // peer still holds a connection).
  startPeerServer: async (
    { startServerWithSchema, playwright, storage, ai, serverRuntime },
    use,
    testInfo
  ) => {
    void startServerWithSchema
    const cleanups: (() => Promise<void>)[] = []
    const booted = { count: 0 }
    await use((options) =>
      bootPeerServer(options ?? {}, {
        testInfo,
        serverRuntime,
        apiRequest: playwright.request,
        storage,
        ai,
        cleanups,
        booted,
      })
    )
    await stopPeerServers(cleanups)
  },

  // Two customer organisations and their people (`./fixtures/organizations`).
  // Every request context it opens is closed at the end of the test.
  startTenantApp: async (
    { startServerWithSchema, executeQuery, mailpit, playwright, page },
    use,
    testInfo
  ) => {
    const cleanups: (() => Promise<void>)[] = []
    await use((app, options) =>
      startTenantScene(app, options ?? {}, {
        startServer: startServerWithSchema,
        executeQuery,
        mailpit,
        apiRequest: playwright.request,
        page,
        browserOrigin: () => String((testInfo as any)._browserOrigin),
        cleanups,
      })
    )
    for (const cleanup of cleanups) await cleanup()
  },

  // Auto-inject Better Auth's emailAndPassword strategy so auth-dependent
  // fixtures (`createAuthenticatedAdmin`, `createAuthenticatedUser`,
  // etc.) actually have a /api/auth/* mount to talk to. Existing schema
  // config is preserved: only fills in `auth.strategies` when missing,
  // never overrides an explicit setting.
  startAuthenticatedServerWithSchema: async ({ startServerWithSchema }, use) => {
    await use(async (appSchema, options) => {
      const existingAuth = (appSchema as { auth?: { strategies?: readonly unknown[] } }).auth
      const needsStrategies =
        existingAuth === undefined ||
        existingAuth.strategies === undefined ||
        existingAuth.strategies.length === 0
      // Only mutate when the spec hasn't already declared its own auth block.
      // We construct a fresh object so we never write back to the caller's input.
      const mergedSchema = needsStrategies
        ? ({
            ...appSchema,
            auth: {
              ...(existingAuth ?? {}),
              strategies: [{ type: 'emailAndPassword' }],
            },
          } as AppEncoded)
        : appSchema
      await startServerWithSchema(mergedSchema, options)
    })
  },

  // Database query fixture with lazy initialization
  executeQuery: async ({}, use, testInfo) => {
    // The database this fixture created itself (when a query ran before any
    // server booted). Only this one is dropped by this fixture's teardown.
    let ownedDbName: string | null = null
    // The same, when the default database is a SQLite file.
    let ownedSqlitePath: string | null = null
    // The database `databaseUrl` currently points at.
    let boundDbName: string | null = null
    let templateManager: DatabaseTemplateManager | null = null
    let databaseUrl: string | null = null

    // Provide query function to test
    const runQuery: ExecuteQueryFn = async (sql, params, options) => {
      // SQLite engine branch: when the spec called `startServerWithSchema`
      // with `databaseEngine: 'sqlite'`, that fixture recorded the engine and
      // the per-test .db path on testInfo. Route queries to the SQLite engine
      // against the SAME file the spawned server uses (WAL mode lets the
      // separate in-fixture connection observe the server's writes). The file
      // is owned by `startServerWithSchema` — `executeQuery` neither creates
      // nor deletes it, except as the test's first query when the default
      // database is SQLite: then it prepares the file the server will adopt, as
      // the PostgreSQL path below does with a template clone.
      if (runsOnSqlite(testInfo)) {
        if ((testInfo as any)._sqliteDbPath === undefined) {
          if ((testInfo as any)._databaseEngine === 'sqlite') {
            throw new Error(
              'SQLite executeQuery requires startServerWithSchema({...}, { databaseEngine: "sqlite" }) to run first'
            )
          }
          ownedSqlitePath = useSqliteFile(testInfo)
          await migrateSqliteFile(ownedSqlitePath)
        }
        return new SqliteTestManager(useSqliteFile(testInfo)).executeQuery(sql, params)
      }

      // A `freshDatabase` boot moved the test onto another database since the
      // last query: forget the cached URL so the block below binds the new one.
      // (The database this fixture itself created stays in `ownedDbName` and is
      // still dropped at teardown.)
      const recordedDbName = (testInfo as any)._testDatabaseName as string | undefined
      if (databaseUrl && recordedDbName !== boundDbName) {
        databaseUrl = null
      }

      // Lazy initialization: create database on first query
      if (!databaseUrl) {
        // Check if database was already initialized by startServerWithSchema
        const existingDbName = (testInfo as any)._testDatabaseName
        if (existingDbName) {
          // Database already created - construct URL
          boundDbName = existingDbName as string
          const connectionUrl = process.env.TEST_DATABASE_CONTAINER_URL
          if (!connectionUrl) {
            throw new Error('Database container not initialized')
          }
          const url = new URL(connectionUrl)
          const pathParts = url.pathname.split('/')
          pathParts[1] = existingDbName as string
          url.pathname = pathParts.join('/')
          databaseUrl = url.toString()
        } else {
          // First query - create database
          templateManager = await getTemplateManager()
          ownedDbName = generateTestDatabaseName(testInfo)
          boundDbName = ownedDbName
          databaseUrl = await templateManager.duplicateTemplate(ownedDbName)
          // Store for startServerWithSchema to reuse
          ;(testInfo as any)._testDatabaseName = ownedDbName
        }
      }

      // Import pg dynamically
      const pg = await import('pg')
      const client = new pg.default.Client({ connectionString: databaseUrl })
      await client.connect()

      // Once the write below has committed, tell a running server about it as
      // the product's own other-process writers do (`./fixtures/sql-write-notice`):
      // the server keeps read answers until a table's generation moves, and on
      // PostgreSQL only a signed notice moves it for a write it did not make.
      const announce = async (): Promise<void> => {
        if (options?.announce === false || !mayHaveWritten(sql)) return
        await announceSqlWrites(
          client,
          new pg.default.Client({ connectionString: databaseUrl ?? undefined })
        )
      }

      try {
        // Execute single query or multiple statements
        if (Array.isArray(sql)) {
          // Multiple statements - execute in a transaction to support SET LOCAL
          await client.query('BEGIN')
          try {
            let result: any = { rows: [], rowCount: 0 }
            for (const statement of sql) {
              result = await client.query(statement, params)
            }
            await client.query('COMMIT')
            await announce()

            // Note: PostgreSQL returns DECIMAL/NUMERIC as strings, but we keep them as-is
            // for test assertions to work correctly (tests expect string values)
            const parsedRows = result.rows

            // Apply single-row spreading logic for transaction results too
            if (parsedRows.length === 1) {
              return {
                ...parsedRows[0],
                rows: parsedRows,
                rowCount: result.rowCount ?? parsedRows.length,
              }
            }

            return {
              rows: parsedRows,
              rowCount: result.rowCount ?? parsedRows.length,
            }
          } catch (error) {
            // Best-effort ROLLBACK: if the connection is already terminated
            // (e.g. test was force-killed mid-query by a Playwright timeout),
            // ROLLBACK itself throws "Connection terminated unexpectedly" and
            // masks the original error. Swallow ROLLBACK failures so the
            // underlying transaction error surfaces in the test report.
            try {
              await client.query('ROLLBACK')
            } catch {
              // Connection already dead — nothing to roll back. Original
              // error is preserved and re-thrown below.
            }
            throw error
          }
        }

        const result = await client.query(sql, params)
        await announce()

        // Note: PostgreSQL returns DECIMAL/NUMERIC as strings, but we keep them as-is
        // for test assertions to work correctly (tests expect string values)
        const parsedRows = result.rows ?? []

        // Return result with convenient properties
        // For single-row results, spread the row properties for easier access
        if (parsedRows.length === 1) {
          return {
            ...parsedRows[0],
            rows: parsedRows,
            rowCount: result.rowCount ?? parsedRows.length,
          }
        }

        return {
          rows: parsedRows,
          rowCount: result.rowCount ?? parsedRows.length,
        }
      } finally {
        await client.end()
      }
    }

    // Every statement list goes through the concurrency-retry wrapper. The
    // whole call is replayed — connection included — because a deadlock leaves
    // the losing connection in a failed-transaction state, and reconnecting is
    // cheaper than reasoning about how much of it we managed to unwind. The
    // lazy-init block above is idempotent, so a replay reuses the database it
    // already provisioned rather than creating a second one.
    await use((sql, params, options) =>
      withPgConcurrencyRetry(() => runQuery(sql, params, options), sql)
    )

    // Cleanup: drop test database if created directly by executeQuery
    // (not if it was already created by startServerWithSchema)
    if (ownedDbName && templateManager) {
      await (templateManager as DatabaseTemplateManager).dropTestDatabase(ownedDbName)
    }
    if (ownedSqlitePath) await new SqliteTestManager(ownedSqlitePath).dropTestDatabase()
  },

  // Bootstrap server fixture — spawns a CLI in bootstrap mode wired to the
  // per-test PostgreSQL database. The test database is provisioned lazily
  // (and reused across calls within the same test). The fixture tears down
  // every spawned server at end-of-test in case the spec forgot try/finally.
  startBootstrapServer: async ({}, use, testInfo) => {
    const { startBootstrapServer: startBootstrapServerHelper } =
      await import('./fixtures/schema-management')
    const spawned: Array<{ stop: () => Promise<void> }> = []
    let bootstrapDbName: string | null = null
    let bootstrapSqlitePath: string | null = null
    let bootstrapTemplateManager: DatabaseTemplateManager | null = null

    await use(async (schema?: Record<string, unknown>) => {
      // Resolve / lazily provision the per-test PostgreSQL database, so
      // executeQuery (which talks to the same DB) observes the spawned
      // server's writes (auth.user, system.sovrium_bootstrap_tokens).
      if (bootEngine(testInfo, undefined) === 'sqlite') {
        const path = useSqliteFile(testInfo)
        const onSqlite = await startBootstrapServerHelper(schema, { databaseUrl: `file:${path}` })
        spawned.push({ stop: onSqlite.stop })
        bootstrapSqlitePath = path
        return onSqlite
      }
      const existingDbName = (testInfo as any)._testDatabaseName as string | undefined
      let databaseUrl: string
      const connectionUrl = process.env.TEST_DATABASE_CONTAINER_URL
      if (!connectionUrl) {
        throw new Error(
          'TEST_DATABASE_CONTAINER_URL not set — database container failed to initialise'
        )
      }
      if (existingDbName) {
        const url = new URL(connectionUrl)
        const pathParts = url.pathname.split('/')
        pathParts[1] = existingDbName
        url.pathname = pathParts.join('/')
        databaseUrl = url.toString()
      } else {
        bootstrapTemplateManager = await getTemplateManager()
        bootstrapDbName = generateTestDatabaseName(testInfo)
        databaseUrl = await bootstrapTemplateManager.duplicateTemplate(bootstrapDbName)
        ;(testInfo as any)._testDatabaseName = bootstrapDbName
      }

      const handle = await startBootstrapServerHelper(schema, { databaseUrl })
      spawned.push({ stop: handle.stop })
      return handle
    })

    // Best-effort cleanup of any server the spec forgot to stop.
    for (const s of spawned) {
      try {
        await s.stop()
      } catch {
        // Server already stopped — ignore.
      }
    }
    // If THIS fixture created the test database (not executeQuery / SWS),
    // drop it now.
    if (bootstrapDbName !== null && bootstrapTemplateManager !== null) {
      await (bootstrapTemplateManager as DatabaseTemplateManager).dropTestDatabase(
        bootstrapDbName as string
      )
    }
    if (bootstrapSqlitePath) await new SqliteTestManager(bootstrapSqlitePath).dropTestDatabase()
  },

  // Static site generation fixture
  generateStaticSite: async ({ serverRuntime }, use) => {
    const tempDirs: string[] = []

    await use(
      async (
        appSchema: Record<string, unknown>,
        config?: Parameters<ServerFixtures['generateStaticSite']>[1]
      ) => {
        // Create temporary output directory
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-static-'))
        const outputDir = join(tempDir, 'dist')
        tempDirs.push(tempDir)

        /**
         * Private `.sovrium/` tree per build, beside this invocation's `dist/`.
         *
         * `SOVRIUM_OUTPUT_DIR` only relocates what the build WRITES. The build
         * still BOOTS — migrations, schema init, the startup chain — and with
         * no `SOVRIUM_DATA_DIR` the child resolves `./.sovrium` against its
         * inherited cwd, which is the repository root and therefore identical
         * for every build this fixture has ever spawned. With `DATABASE_URL`
         * unset (the zero-config SQLite default) that makes concurrent builds
         * migrate ONE `<repo>/.sovrium/database.db` and lose the race as
         * `SQLiteError: database is locked`.
         *
         * Isolating here is what every other CLI fixture already does — see
         * `createTempDataDir` in `specs/fixtures/cli.ts`, whose docstring is
         * this same race written up for spawned servers. An ambient
         * `SOVRIUM_DATA_DIR` is honoured as the deliberate escape hatch it is
         * there, for the same reason.
         *
         * Nesting it under `tempDir` rather than minting a second `mkdtemp`
         * keeps it on the existing teardown: `tempDirs` is already removed
         * recursively when the fixture closes.
         */
        const dataDir = childBaseEnv().SOVRIUM_DATA_DIR || join(tempDir, '.sovrium')

        // Build environment variables from config
        const env: Record<string, string> = {
          ...childBaseEnv(),
          NODE_ENV: 'development', // Prevent production CSS check in test servers
          // Badge default-OFF for spec-generated static sites — same
          // baseline-churn suppression as startServerWithSchema above;
          // specs opt back in with an explicit `badge: true`.
          APP_SCHEMA: JSON.stringify({ badge: false, ...appSchema }),
          SOVRIUM_OUTPUT_DIR: outputDir,
          SOVRIUM_DATA_DIR: dataDir,
          // Blanked, never inherited. `sovrium build` WRITES its stylesheet to
          // `SOVRIUM_CSS_FILE`, and the worker's env carries the suite's shared
          // read-only baseline there whenever an in-process server is up in the same
          // test (`applyInProcessEnv` in `fixtures/inprocess-env.ts`). Inheriting it
          // would overwrite that baseline and fail global teardown's hash guard. Empty
          // is the product's "unset", so the build writes `output.css` inside the
          // private `dataDir` above; deleting the key instead would let `bun run`
          // re-read it from a worktree's `.env.local`.
          SOVRIUM_CSS_FILE: '',
        } as Record<string, string>

        if (config?.baseUrl) env.SOVRIUM_BASE_URL = config.baseUrl
        if (config?.basePath) env.SOVRIUM_BASE_PATH = config.basePath
        if (config?.deployment) env.SOVRIUM_DEPLOYMENT = config.deployment
        if (config?.languages) env.SOVRIUM_LANGUAGES = config.languages.join(',')
        if (config?.defaultLanguage) env.SOVRIUM_DEFAULT_LANGUAGE = config.defaultLanguage
        if (config?.generateSitemap !== undefined) {
          env.SOVRIUM_GENERATE_SITEMAP = String(config.generateSitemap)
        }
        if (config?.generateRobotsTxt !== undefined) {
          env.SOVRIUM_GENERATE_ROBOTS = String(config.generateRobotsTxt)
        }
        if (config?.generateManifest !== undefined) {
          env.SOVRIUM_GENERATE_MANIFEST = String(config.generateManifest)
        }
        if (config?.bundleOptimization) {
          env.SOVRIUM_BUNDLE_OPTIMIZATION = config.bundleOptimization
        }
        if (config?.publicDir) {
          env.SOVRIUM_PUBLIC_DIR = config.publicDir
        }

        // Execute CLI command
        const { spawn } = await import('node:child_process')
        await new Promise<void>((resolve, reject) => {
          const cli = sovriumArgv(['build'], { runtime: serverRuntime })
          const proc = spawn(...cli, {
            env,
            stdio: 'pipe',
          })

          const outputBuffer: string[] = []

          proc.stdout?.on('data', (data) => {
            outputBuffer.push(data.toString())
          })

          proc.stderr?.on('data', (data) => {
            outputBuffer.push(data.toString())
          })

          // The timer must be cleared on exit, or a build that finishes in 3s
          // still leaves a 60s handle alive holding the fixture open.
          const killTimer = setTimeout(() => {
            proc.kill()
            reject(new Error('Static generation timed out after 60 seconds'))
          }, 60_000)

          proc.on('exit', (code, signal) => {
            clearTimeout(killTimer)
            if (code === 0) {
              resolve()
              return
            }
            // `code === null` means the child was KILLED, not that the build
            // failed. Reporting "failed with code null" sends the reader
            // hunting for a build defect that never happened — the real cause
            // is external (OOM under parallel load, a runner reaping).
            if (signal !== null) {
              reject(
                new Error(
                  `Static generation was killed by signal ${signal} (the build did not fail — ` +
                    `the process was terminated externally, typically memory pressure under ` +
                    `parallel load). Output: ${outputBuffer.join('\n')}`
                )
              )
              return
            }
            reject(
              new Error(
                `Static generation failed with code ${code}. Output: ${outputBuffer.join('\n')}`
              )
            )
          })

          proc.on('error', (error) => {
            clearTimeout(killTimer)
            reject(new Error(`Failed to spawn process: ${error.message}`))
          })
        })

        return outputDir
      }
    )

    // Cleanup: Remove all temporary directories
    for (const tempDir of tempDirs) {
      await rm(tempDir, { recursive: true, force: true })
    }
  },

  /**
   * Start CLI server with a config file (JSON or YAML)
   *
   * This fixture handles:
   * - Creating a temporary config file
   * - Starting the CLI server with the config
   * - Database initialization if needed
   * - Automatic cleanup on test end
   *
   * @example JSON config
   * ```typescript
   * test('should load JSON config', async ({ startCliServerWithConfig, page }) => {
   *   const server = await startCliServerWithConfig({
   *     config: { name: 'my-app', tables: [...] },
   *     format: 'json'
   *   })
   *   await page.goto(server.url)
   * })
   * ```
   *
   * @example YAML config
   * ```typescript
   * test('should load YAML config', async ({ startCliServerWithConfig, page }) => {
   *   const server = await startCliServerWithConfig({
   *     config: 'name: my-app\ntables: []',
   *     format: 'yaml'
   *   })
   * })
   * ```
   */
  startCliServerWithConfig: async ({ page, serverRuntime }, use, testInfo) => {
    // One teardown per server started, run in reverse at the end of the test. A
    // regression test boots this fixture once per step, and a single slot would be
    // overwritten on every call: only the LAST server would be stopped, and every
    // earlier one would outlive the test holding its port.
    const cleanups: (() => Promise<void>)[] = []

    await use(async (options) => {
      // Prepare config content
      const content =
        typeof options.config === 'string' ? options.config : JSON.stringify(options.config)

      // Create temp config file
      const configPath = await createTempConfigFile(content, options.format)

      // Prepare database URL if needed
      let databaseUrl = options.databaseUrl
      let testDbName: string | null = null
      let templateManager: Awaited<ReturnType<typeof getTemplateManager>> | null = null

      if (!databaseUrl && bootEngine(testInfo, undefined) === 'sqlite') {
        // A file of its own per server, as the clone below is.
        delete (testInfo as any)._sqliteDbPath
        const path = useSqliteFile(testInfo)
        cleanups.push(() => new SqliteTestManager(path).dropTestDatabase())
        databaseUrl = `file:${path}`
      } else if (!databaseUrl) {
        // Create isolated test database
        templateManager = await getTemplateManager()
        testDbName = generateTestDatabaseName(testInfo)
        databaseUrl = await templateManager.duplicateTemplate(testDbName)
        ;(testInfo as any)._testDatabaseName = testDbName
      }

      // Start CLI server with config file
      const { spawn } = await import('node:child_process')
      const { MailpitHelper: MH } = await import('./fixtures/email')
      const mailpit = new MH()
      const smtpEnv = mailpit.getSmtpEnv('noreply@sovrium.com', { fromName: 'Sovrium' })

      // Isolate lock file per server instance to allow parallel test workers
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))

      // 127.0.0.1 unless the spec names a bind — see TEST_SERVER_BIND_HOST.
      const bindHost = options.hostname || TEST_SERVER_BIND_HOST
      const cli = sovriumArgv(['start', configPath], { runtime: serverRuntime })
      const serverProcess = spawn(...cli, {
        env: {
          ...childBaseEnv(),
          NODE_ENV: 'development', // Prevent production CSS check in test servers
          PORT: options.port?.toString() || '0',
          SOVRIUM_LOCK_DIR: lockDir, // Isolate lock file per test
          SOVRIUM_BIND_HOST: bindHost,
          HOSTNAME: '',
          DATABASE_URL: databaseUrl,
          ...smtpEnv,
          AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
          SOVRIUM_ENCRYPTION_KEY: 'test-encryption-key-for-e2e-testing-do-not-use-in-prod',
          RATE_LIMIT_WINDOW_SECONDS: '5', // Fast rate limit windows for tests (5s instead of 60s production default)
          ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
            SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
          }),
        },
        stdio: 'pipe',
      })

      // Clean up lock dir when server exits
      serverProcess.once('exit', () => {
        rm(lockDir, { recursive: true, force: true }).catch(() => {})
      })

      // Registered BEFORE the readiness wait, so a boot that never becomes
      // ready is stopped by the test's teardown like any other.
      cleanups.push(async () => {
        await stopServer(serverProcess)
        await cleanupTempConfigFile(configPath)
        if (testDbName && templateManager) {
          await templateManager.dropTestDatabase(testDbName)
        }
      })

      // Wait for server to be ready
      // Use higher timeout on CI (30s) to account for slow startup (CSS compilation, migrations)
      // Same budget as `waitForServerPort` in specs/fixtures/server.ts — see the
      // comment there for why the local value is 200 (20s) and why raising it
      // cannot mask a genuinely-failing boot.
      const maxAttempts = process.env.CI ? 300 : 200
      const port = await new Promise<number>((resolve, reject) => {
        const outputBuffer: string[] = []
        let attempts = 0
        let settled = false

        const cleanup = () => {
          clearInterval(interval)
          serverProcess.removeListener('exit', onExit)
        }

        const checkOutput = (data: Buffer) => {
          const output = data.toString()
          outputBuffer.push(output)
          if (!settled) {
            // Any bind host: the banner prints the one the server bound. Never
            // the degraded holding listener's line, which answers 503 on every
            // route; when the server recovers it announces again, possibly on
            // another port, and that LAST real announcement is the one to use.
            const servingPort = readListenerState(outputBuffer.join('')).servingPort
            if (servingPort !== null) {
              settled = true
              cleanup()
              resolve(servingPort)
            }
          }
        }

        serverProcess.stdout?.on('data', checkOutput)
        serverProcess.stderr?.on('data', checkOutput)

        serverProcess.on('error', (error) => {
          if (!settled) {
            settled = true
            cleanup()
            reject(new Error(`${SPAWN_FAILED} ${error.message}`))
          }
        })

        const interval = setInterval(() => {
          attempts++
          if (attempts >= maxAttempts && !settled) {
            settled = true
            cleanup()
            reject(
              new Error(
                `${PORT_WAIT_TIMEOUT} ${maxAttempts * 100}ms. Output: ${outputBuffer.join('\n')}`
              )
            )
          }
        }, 100)

        const onExit = (code: number | null) => {
          if (!settled) {
            settled = true
            cleanup()
            reject(new Error(exitedBeforeStart(code, outputBuffer.join('\n'))))
          }
        }
        serverProcess.once('exit', onExit)
      })

      const clientHost = clientHostForServerEnv({ SOVRIUM_BIND_HOST: bindHost })
      const serverUrl = `http://${clientHost}:${port}`
      await refuseSharedLocalhostPort({ clientHost, bindHost, port })

      // Verify server is accepting connections with a health check.
      // Bounded for the same reason as its twin in `specs/fixtures/server.ts`:
      // an unbounded await here turns a suspended host into a silent stall.
      const healthResponse = await fetch(`${serverUrl}/api/health`, {
        signal: AbortSignal.timeout(30_000),
      }).catch((cause: unknown) => {
        throw new Error('CLI server health check failed with status timeout after 30000ms', {
          cause,
        })
      })
      if (!healthResponse.ok) {
        throw new Error(`CLI server health check failed with status ${healthResponse.status}`)
      }
      announceStartedDatabase(databaseUrl)

      // Store serverUrl in testInfo for other fixtures. This server's env is
      // fixed and declares no `BASE_URL`: a browser is on its own address.
      ;(testInfo as any)._serverUrl = serverUrl
      const browserOrigin = new URL(serverUrl).origin
      ;(testInfo as any)._browserOrigin = browserOrigin

      // Configure page.goto and page.request like startServerWithSchema
      // @ts-expect-error - Setting baseURL for assertions
      page._browserContext._options.baseURL = serverUrl

      followServerInNewTabs(page, serverUrl)
      const originalGoto = page.goto.bind(page)
      page.goto = (url: string, opts?: Parameters<typeof page.goto>[1]) => {
        const fullUrl = url.startsWith('/') ? `${serverUrl}${url}` : url
        return originalGoto(fullUrl, opts)
      }

      // Override page.request methods
      const originalPost = page.request.post.bind(page.request)
      const originalGet = page.request.get.bind(page.request)
      page.request.post = (urlOrRequest, opts?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        const sent =
          typeof fullUrl === 'string'
            ? withBrowserOriginOnAuthPost(fullUrl, opts, { url: serverUrl, origin: browserOrigin })
            : opts
        return originalPost(fullUrl, sent)
      }
      page.request.get = (urlOrRequest, opts?) => {
        const url = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${serverUrl}${url}` : url
        return originalGet(fullUrl, opts)
      }

      return { url: serverUrl, port }
    })

    // Cleanup: every server this test started, newest first. One failing
    // teardown must not leave the servers after it running, so all of them run
    // and the first failure is rethrown afterwards.
    const failures: unknown[] = []
    for (const cleanup of cleanups.reverse()) {
      await cleanup().catch((error: unknown) => failures.push(error))
    }
    if (failures.length > 0) throw failures[0]
  },

  // Auth fixtures
  signUp: async ({ page, executeQuery }, use, testInfo) => {
    await use(async (data: SignUpData): Promise<AuthResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await withRetry(() =>
        page.request.post('/api/auth/sign-up/email', {
          data: {
            email: data.email,
            password: data.password,
            name: data.name,
          },
        })
      )

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Sign up failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      const result = await response.json()

      // Per-user OAuth2 connection tokens, seeded by the harness before the spec
      // proceeds (the server does not seed them on sign-up). A no-op unless the running
      // app declares a `scope: 'user'` oauth2 connection.
      const app = (testInfo as any)._appSchema
      if (userScopedOAuth2Connections(app).length > 0) {
        await seedConnectionTokensForUser({
          app,
          userId: result.user.id,
          userEmail: result.user.email ?? data.email,
          executeQuery,
          dialect: runsOnSqlite(testInfo) ? 'sqlite' : 'postgres',
          seed: (testInfo as any)._connectionTokenSeed,
          encryptionKey: (testInfo as any)._serverEncryptionKey,
        })
      }

      // Better Auth returns { user, token } directly, not { user, session }
      // Construct session object from the token for AuthResult compatibility
      return {
        user: result.user,
        session: result.token
          ? {
              id: '', // Not provided by Better Auth sign-up response
              userId: result.user.id,
              token: result.token,
              expiresAt: '', // Not provided by Better Auth sign-up response
            }
          : undefined,
        token: result.token,
      }
    })
  },

  signIn: async ({ page }, use, testInfo) => {
    await use(async (data: SignInData): Promise<AuthResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await withRetry(() =>
        page.request.post('/api/auth/sign-in/email', {
          data: {
            email: data.email,
            password: data.password,
            rememberMe: data.rememberMe ?? false,
          },
        })
      )

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Sign in failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      const result = await response.json()

      // Better Auth returns { user, token } directly, not { user, session }
      // Construct session object from the token for AuthResult compatibility
      return {
        user: result.user,
        session: result.token
          ? {
              id: '', // Not provided by Better Auth sign-in response
              userId: result.user.id,
              token: result.token,
              expiresAt: '', // Not provided by Better Auth sign-in response
            }
          : undefined,
        token: result.token,
      }
    })
  },

  signOut: async ({ page }, use, testInfo) => {
    await use(async (): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await withRetry(() => page.request.post('/api/auth/sign-out'))

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Sign out failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },

  createAuthenticatedUser: async ({ signUp, signIn }, use) => {
    await use(async (data?: Partial<SignUpData>): Promise<AuthResult> => {
      const testId = generateTestId()
      const userData: SignUpData = {
        email: data?.email || `test-${testId}@example.com`,
        password: data?.password || 'TestPassword123!',
        name: data?.name || `Test User ${testId}`,
      }

      // Sign up the user
      await signUp(userData)

      // Sign in to get session cookies
      const signInResult = await signIn({
        email: userData.email,
        password: userData.password,
      })

      return signInResult
    })
  },

  createAuthenticatedAdmin: async (
    { createAuthenticatedUser, page, signIn, executeQuery },
    use,
    testInfo
  ) => {
    await use(async (data?: Partial<SignUpData>): Promise<AuthResult> => {
      // Create user first
      const user = await createAuthenticatedUser(data)

      // Set role to admin via direct database update
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started.')
      }

      // Try admin API first (requires existing admin user)
      const response = await withRetry(() =>
        page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: user.user.id,
            role: 'admin',
          },
        })
      )

      // If admin API is not available (403 = Better Auth's native admin-role
      // denial; 404 = Sovrium S1 anti-enumeration response from
      // applyAdminRoleCheckMiddleware — first user, no admin exists yet), use
      // direct database update.
      if (response.status() === 403 || response.status() === 404) {
        // Fallback: Direct database update for first user scenario.
        // Dialect-aware: Postgres uses `auth.user` (schema-qualified) + `$1`
        // placeholders; SQLite uses `auth_user` (flat prefix — no schemas)
        // + `?` placeholders. The fixture engine routes the statement
        // through the right driver.
        const isSqlite = runsOnSqlite(testInfo)
        await grantRoleInDatabase(executeQuery, isSqlite, user.user.id, 'admin')

        // Return the user with updated role (no need to re-authenticate, session still valid)
        return { ...user, user: { ...user.user, role: 'admin' } }
      }

      // If other error, throw
      if (!response.ok()) {
        throw new Error(
          `Admin API endpoint failed (status: ${response.status()}). ` +
            `To use createAuthenticatedAdmin, configure Better Auth admin plugin in your test schema. ` +
            `Alternative: use createAuthenticatedUser() and set role manually via executeQuery()`
        )
      }

      // Re-authenticate after session revocation (set-role revokes all sessions when it succeeds)
      const testId = data?.email || user.user.email
      const password = data?.password || 'TestPassword123!'
      const signInResult = await signIn({ email: testId, password })

      return signInResult
    })
  },

  createAuthenticatedViewer: async (
    { createAuthenticatedUser, page, signIn, executeQuery },
    use,
    testInfo
  ) => {
    await use(async (data?: Partial<SignUpData>): Promise<AuthResult> => {
      // Create user first
      const user = await createAuthenticatedUser(data)

      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started.')
      }

      // Try admin API first (requires Better Auth admin plugin)
      const response = await withRetry(() =>
        page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: user.user.id,
            role: 'viewer',
          },
        })
      )

      if (!response.ok()) {
        // Fallback: Direct database update if admin API not available.
        // Dialect-aware: `auth.user`/`$1` (Postgres) vs `auth_user`/`?` (SQLite).
        const isSqlite = runsOnSqlite(testInfo)
        await grantRoleInDatabase(executeQuery, isSqlite, user.user.id, 'viewer')
      }

      // Re-authenticate after role change (set-role API revokes all sessions)
      const testId = data?.email || user.user.email
      const password = data?.password || 'TestPassword123!'
      const signInResult = await signIn({ email: testId, password })

      return signInResult
    })
  },

  createAuthenticatedMember: async (
    { createAuthenticatedUser, executeQuery, signIn },
    use,
    testInfo
  ) => {
    await use(async (data?: Partial<SignUpData>): Promise<AuthResult> => {
      // Create user first
      const user = await createAuthenticatedUser(data)

      // Set role to member using direct database update.
      // Dialect-aware: `auth.user`/`$1` (Postgres) vs `auth_user`/`?` (SQLite).
      const isSqlite = runsOnSqlite(testInfo)
      const authUserTable = isSqlite ? 'auth_user' : 'auth.user'
      const placeholder = isSqlite ? '?' : '$1'
      await executeQuery(`UPDATE ${authUserTable} SET role = 'member' WHERE id = ${placeholder}`, [
        user.user.id,
      ])

      // Re-authenticate to get session with updated role
      const testId = data?.email || user.user.email
      const password = data?.password || 'TestPassword123!'
      const signInResult = await signIn({ email: testId, password })

      return signInResult
    })
  },

  createAuthenticatedEngineer: async (
    { createAuthenticatedUser, executeQuery, signIn },
    use,
    testInfo
  ) => {
    await use(async (data?: Partial<SignUpData>): Promise<AuthResult> => {
      // Create user first
      const user = await createAuthenticatedUser(data)

      // Set role to the custom `engineer` operator role via direct DB update.
      // The app config under test must declare `engineer` as its top-level
      // custom role for the engine to resolve it to the admin/operator tier.
      // Dialect-aware: `auth.user`/`$1` (Postgres) vs `auth_user`/`?` (SQLite).
      const isSqlite = runsOnSqlite(testInfo)
      const authUserTable = isSqlite ? 'auth_user' : 'auth.user'
      const placeholder = isSqlite ? '?' : '$1'
      await executeQuery(
        `UPDATE ${authUserTable} SET role = 'engineer' WHERE id = ${placeholder}`,
        [user.user.id]
      )

      // Re-authenticate to get session with the updated role
      const testId = data?.email || user.user.email
      const password = data?.password || 'TestPassword123!'
      const signInResult = await signIn({ email: testId, password })

      return signInResult
    })
  },

  // Email testing fixture
  mailpit: async ({}, use) => {
    const testId = generateTestId()
    const mailpit = new MailpitHelper({ testId })

    // Tests are isolated via testId-namespaced email addresses.
    // Do NOT call clearEmails() here — it deletes ALL emails globally,
    // causing 404 race conditions with parallel workers.

    await use(mailpit)
  },

  // Storage testing fixture (MinIO S3-compatible).
  // Each test gets a dedicated bucket "test-${testId}" on shared MinIO,
  // mirroring the Postgres template-clone pattern. No path-prefix needed.
  storage: async ({ executeQuery }, use, testInfo) => {
    const testId = generateStorageTestId()
    const storage = new StorageTestHelper({
      testId,
      // Only used when a seed names a bucket. Mirrors what a real upload
      // writes, so a seeded object is bound the way an uploaded one is.
      // `id` and `created_at` are supplied explicitly: on SQLite both are
      // Drizzle `$defaultFn` defaults, which a raw INSERT bypasses.
      recordCatalogRow: async ({ key, mimeType, size, bucket }) => {
        const sqlite = runsOnSqlite(testInfo)
        const table = sqlite ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
        const marks = sqlite
          ? ['?', '?', '?', '?', '?', '?', '?', '?']
          : ['$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8']
        const filename = key.split('/').at(-1) ?? key
        await executeQuery(
          `INSERT INTO ${table}
             (id, key, filename, mime_type, size, storage_provider, bucket, created_at)
           VALUES (${marks.join(', ')})`,
          [
            crypto.randomUUID(),
            key,
            filename,
            mimeType,
            size,
            's3',
            bucket,
            sqlite ? Date.now() : new Date().toISOString(),
          ]
        )
      },
    })
    await storage.setup() // CreateBucket
    try {
      await use(storage)
    } finally {
      await storage.teardown() // Sweep objects + DeleteBucket
    }
  },

  // Webhook receiver fixture (per-test isolation via path-prefixed testId).
  // Backed by a global in-process server started in global-setup.ts.
  // No setup/teardown needed — payload store is cleared per testId after use.
  webhook: async ({}, use) => {
    const helper = new WebhookTestHelper()
    try {
      await use(helper)
    } finally {
      // Best-effort cleanup; ignore errors so test results aren't masked.
      try {
        await helper.clearPayloads()
      } catch {
        // Server may already be shut down at end of run.
      }
    }
  },

  // Mock server fixture (per-test isolation via path-prefixed testId).
  // Backed by a global in-process server started in global-setup.ts.
  // Replaces external HTTP services (httpbin.org, httpstat.us,
  // jsonplaceholder, example.com images) AND impersonates OAuth2 providers.
  // Each test gets a fresh testId; per-testId state is auto-allocated on
  // first request and cleared after use.
  mockServer: async ({}, use) => {
    const testId = generateMockServerTestId()
    const helper = new MockServer({ testId })
    try {
      await use(helper)
    } finally {
      try {
        await helper.clear()
      } catch {
        // Server may already be shut down at end of run.
      }
    }
  },

  // File-transfer doubles (SFTP, FTP/FTPS): factories, so a spec picks its
  // accounts, TLS mode and size cap. The modules are imported on first use, so
  // a test that never asks for them loads neither `ssh2` nor the FTP server.
  sftpDouble: async ({}, use) => {
    const doubles: SftpDouble[] = []
    try {
      await use(async (options) => {
        const { startSftpDouble } = await import('./fixtures/sftp-double')
        const double = await startSftpDouble(options)
        doubles.push(double)
        return double
      })
    } finally {
      await Promise.all(doubles.map((double) => double.stop()))
    }
  },

  ftpDouble: async ({}, use) => {
    const doubles: FtpDouble[] = []
    try {
      await use(async (options) => {
        const { startFtpDouble } = await import('./fixtures/ftp-double')
        const double = await startFtpDouble(options)
        doubles.push(double)
        return double
      })
    } finally {
      await Promise.all(doubles.map((double) => double.stop()))
    }
  },

  // MCP client helper (JSON-RPC over HTTP) — wraps `request` so spec bodies
  // remain intent-focused instead of repeating the JSON-RPC envelope per call.
  // Lazy: does not connect until the spec calls `mcpClient.connect('http', t)`.
  // No setup/teardown — relies on the per-test `request` fixture lifetime.
  mcpClient: async ({ request }, use) => {
    const helper = new McpTestHelper(request)
    await use(helper)
  },

  // OAuth 2.1 / OIDC client helper — wraps Better Auth oauth-provider plugin
  // endpoints (/api/auth/oauth2/*) so spec bodies stay intent-focused
  // instead of repeating x-www-form-urlencoded boilerplate per RFC.
  // No setup/teardown — relies on the per-test `request` fixture lifetime.
  // `registerClient` registers through the spec's own session and, when the AS
  // refuses that session, through an ADMIN registrar in a cookie jar of its
  // own (see `OAuthTestHelper`). The registrar is opened lazily, once per
  // server + database, so a spec that never needs it creates no extra account.
  oauthClient: async ({ request, playwright, executeQuery }, use, testInfo) => {
    const opened: Array<{ readonly key: string; readonly context: APIRequestContext }> = []
    const adminRegistrar = async (): Promise<APIRequestContext> => {
      const serverUrl = (testInfo as any)._serverUrl as string | undefined
      if (!serverUrl) throw new Error('Server not started. Call startServerWithSchema first.')
      // The origin a browser on this server's app is on (`./fixtures/auth-origin`).
      const origin =
        ((testInfo as any)._browserOrigin as string | undefined) ?? new URL(serverUrl).origin
      const key = `${serverUrl}|${origin}|${(testInfo as any)._testDatabaseName ?? (testInfo as any)._sqliteDbPath ?? ''}`
      const reused = opened.find((entry) => entry.key === key)
      if (reused) return reused.context
      // Its requests name their `Origin` as a browser on the app's page does: the
      // sign-in and the registration carry the sign-up's cookie (DEC-1795).
      const context = await playwright.request.newContext({
        baseURL: serverUrl,
        extraHTTPHeaders: { origin },
      })
      opened.push({ key, context })
      const email = `oauth-registrar-${crypto.randomUUID().slice(0, 8)}@harness.example`
      const password = 'OAuth-Registrar-2026!'
      const signedUp = await context.post('/api/auth/sign-up/email', {
        data: { email, password, name: 'OAuth Registrar' },
      })
      if (!signedUp.ok()) {
        throw new Error(
          `oauthClient: the admin registrar could not sign up (${signedUp.status()}): ` +
            'registering a client the AS refused to the spec needs open sign-up'
        )
      }
      const { user } = (await signedUp.json()) as { user: { id: string } }
      const isSqlite = runsOnSqlite(testInfo)
      await executeQuery(
        `UPDATE ${isSqlite ? 'auth_user' : 'auth.user'} SET role = 'admin' WHERE id = ${isSqlite ? '?' : '$1'}`,
        [user.id]
      )
      const signedIn = await context.post('/api/auth/sign-in/email', { data: { email, password } })
      if (!signedIn.ok()) {
        throw new Error(`oauthClient: the admin registrar could not sign in (${signedIn.status()})`)
      }
      return context
    }
    await use(new OAuthTestHelper(request, adminRegistrar))
    await Promise.all(opened.map(({ context }) => context.dispose()))
  },

  // AI testing fixture (mock OpenAI-compatible server)
  ai: async ({}, use) => {
    const testId = generateAiTestId()
    const ai = new AiTestHelper({ testId })

    // Tests are isolated via testId-scoped state in the mock AI server.
    // The server extracts testId from X-Test-Id header (test control endpoints)
    // or Authorization: Bearer {testId} (OpenAI endpoints called by the app).
    // No global reset needed — each test has its own state namespace.

    await use(ai)
  },

  // API Key fixtures
  createApiKey: async ({ page }, use, testInfo) => {
    await use(async (data?: ApiKeyCreateData): Promise<ApiKeyResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/api-key/create', {
        data: data || {},
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Create API key failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      return response.json()
    })
  },

  listApiKeys: async ({ page }, use, testInfo) => {
    await use(async (): Promise<ApiKey[]> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.get('/api/auth/api-key/list')

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `List API keys failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      // The plugin answers `{ apiKeys, total }`, not a bare array.
      const body = (await response.json()) as { apiKeys: ApiKey[] }
      return body.apiKeys
    })
  },

  deleteApiKey: async ({ page }, use, testInfo) => {
    await use(async (keyId: string): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      // POST with a `keyId` body — the plugin exposes no `DELETE /:id` route.
      const response = await page.request.post('/api/auth/api-key/delete', {
        data: { keyId },
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Delete API key failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },

  createApiKeyAuth: async ({ createApiKey }, use) => {
    await use(async (data?: ApiKeyCreateData): Promise<{ headers: { 'x-api-key': string } }> => {
      const apiKey = await createApiKey(data)
      return {
        headers: {
          'x-api-key': apiKey.key,
        },
      }
    })
  },

  // Two-Factor fixtures
  enableTwoFactor: async ({ page }, use, testInfo) => {
    await use(async (): Promise<TwoFactorSetupResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/two-factor/enable')

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Enable 2FA failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      return response.json()
    })
  },

  verifyTwoFactor: async ({ page }, use, testInfo) => {
    await use(async (code: string): Promise<TwoFactorVerifyResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/two-factor/verify', {
        data: { code },
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Verify 2FA failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      return response.json()
    })
  },

  disableTwoFactor: async ({ page }, use, testInfo) => {
    await use(async (code: string): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: { code },
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Disable 2FA failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },

  generateTotpCode: async ({}, use) => {
    await use((secret: string): string => {
      // TOTP implementation using HMAC-SHA1
      const epoch = Math.floor(Date.now() / 1000)
      const timeStep = 30
      const counter = Math.floor(epoch / timeStep)

      // Convert counter to 8-byte buffer
      const counterBuffer = Buffer.alloc(8)
      counterBuffer.writeBigUInt64BE(BigInt(counter))

      // Decode base32 secret
      const base32Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
      let bits = ''
      for (const char of secret.toUpperCase().replace(/=+$/, '')) {
        const val = base32Chars.indexOf(char)
        if (val === -1) continue
        bits += val.toString(2).padStart(5, '0')
      }
      const secretBuffer = Buffer.alloc(Math.floor(bits.length / 8))
      for (let i = 0; i < secretBuffer.length; i++) {
        secretBuffer[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2)
      }

      // Generate HMAC
      const hmac = createHmac('sha1', secretBuffer)
      hmac.update(counterBuffer)
      const hash = hmac.digest()

      // Dynamic truncation
      const offset = hash[hash.length - 1]! & 0x0f
      const binary =
        ((hash[offset]! & 0x7f) << 24) |
        ((hash[offset + 1]! & 0xff) << 16) |
        ((hash[offset + 2]! & 0xff) << 8) |
        (hash[offset + 3]! & 0xff)

      const otp = binary % 1_000_000
      return otp.toString().padStart(6, '0')
    })
  },

  // Admin fixtures
  adminCreateUser: async ({ page }, use, testInfo) => {
    await use(async (data: AdminCreateUserData): Promise<AdminUserResult> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/admin/create-user', {
        data,
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Admin create user failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }

      // Better Auth's `/admin/create-user` already answers `{ user: {...} }` (vendored
      // `plugins/admin/routes.ts` → `parseUserOutput`), so wrapping the whole body a
      // second time would produce `{ user: { user: {...} } }`, a shape the declared
      // `AdminUserResult` (`{ user: AuthUser }`) does not describe. `response.json()`
      // is `any`, so TypeScript would not see the discrepancy and every caller reading
      // `result.user.id` would silently get `undefined`. Unwrap so the fixture honours
      // its own type.
      const result = (await response.json()) as { user?: AdminUserResult['user'] }
      return { user: result.user ?? (result as AdminUserResult['user']) }
    })
  },

  adminBanUser: async ({ page }, use, testInfo) => {
    await use(async (userId: string): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId },
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Admin ban user failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },

  adminUnbanUser: async ({ page }, use, testInfo) => {
    await use(async (userId: string): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await page.request.post('/api/auth/admin/unban-user', {
        data: { userId },
      })

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Admin unban user failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },

  adminListUsers: async ({ page }, use, testInfo) => {
    await use(
      async (filters?: {
        search?: string
        role?: string
        banned?: boolean
      }): Promise<{ users: any[] }> => {
        const serverUrl = (testInfo as any)._serverUrl
        if (!serverUrl) {
          throw new Error('Server not started. Call startServerWithSchema first.')
        }

        const params = new URLSearchParams()
        if (filters?.search) params.set('search', filters.search)
        if (filters?.role) params.set('role', filters.role)
        if (filters?.banned !== undefined) params.set('banned', String(filters.banned))

        const response = await page.request.get(`/api/auth/admin/list-users?${params}`)

        if (!response.ok()) {
          const errorData = await response.json().catch(() => ({}))
          throw new Error(
            `Admin list users failed with status ${response.status()}: ${JSON.stringify(errorData)}`
          )
        }

        return response.json()
      }
    )
  },

  adminSetRole: async ({ page }, use, testInfo) => {
    await use(async (userId: string, role: string): Promise<void> => {
      const serverUrl = (testInfo as any)._serverUrl
      if (!serverUrl) {
        throw new Error('Server not started. Call startServerWithSchema first.')
      }

      const response = await withRetry(() =>
        page.request.post('/api/auth/admin/set-role', {
          data: { userId, role },
        })
      )

      if (!response.ok()) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(
          `Admin set role failed with status ${response.status()}: ${JSON.stringify(errorData)}`
        )
      }
    })
  },
})

// `E2E_RUN_FIXME=1 bun test:e2e -- <spec file> --grep <ID>` runs a `test.fixme`
// as if it were live: how the reason of a RED criterion is read without a copy
// of its file. `--grep` picks the one; without it every fixme of the file runs.
// It is `test` itself, not a wrapper, so a report still names the right line.
if (process.env['E2E_RUN_FIXME'] === '1') Object.assign(test, { fixme: test })

// Re-export Playwright essentials
export { expect } from '@playwright/test'
export type { Locator } from '@playwright/test'

// Re-export from modular files
export type { MailpitEmail } from './fixtures/email'
export {
  createTempConfigFile,
  cleanupTempConfigFile,
  createTempPublicDir,
  cleanupTempPublicDir,
  startCliWithConfigFile,
  captureCliOutput,
  captureRuntimeOutput,
  spawnProductionCli,
  TEST_ENCRYPTION_KEY,
} from './fixtures/cli'
export type { ExecuteQueryFn } from './fixtures/database'
export {
  getLatestRunByName,
  findAutomationRunsByName,
  findRunActorsByName,
  findRunSteps,
  countRunsByName,
  countRunsByNameAndStatus,
  waitForSettledRuns,
} from './fixtures/automations'
export {
  findConnectionByName,
  findTokenForUser,
  countTokensForConnection,
  findAppTokenForConnection,
  expireAppTokenForConnection,
  degradeToPreUpgradeUserToken,
  decryptToken,
} from './fixtures/connections'
export {
  waitForEmbeddings,
  waitForEmbeddingsRemoved,
  waitForEmbeddingContent,
} from './fixtures/rag'
export {
  getLatestSubmissionByFormName,
  findSubmissionsByFormName,
  countSubmissionsByFormName,
  countSubmissionsByFormNameAndStatus,
  getSubmittedDataField,
  seedSubmission,
} from './fixtures/form-submissions'
// Cross-dialect parameterization helper for `@regression` workflows (ADR-016)
export { eachDialect } from './fixtures/dialect-parameterize'
export { freshOnFirstBoot } from './fixtures/fresh-boot'
export type { DatabaseDialect } from './fixtures/dialect-parameterize'
// Cross-dialect catalog-introspection helpers (for catalog-heavy
// specs like specs/tables/relationships.spec.ts on SQLite)
export {
  getForeignKeyColumns,
  getColumnNullability,
  getIndexCountForColumn,
  getForeignKeyCount,
  getRowCount,
  getColumnCount,
  getViewExists,
  getColumnInfo,
  getColumnMaxLength,
} from './fixtures/catalog-helpers'
// Cross-dialect `user_access` seed helper (for the row-level
// permission specs, whose raw scope-grant INSERT was Postgres-only)
export { userAccessInsert } from './fixtures/user-access-seed'
// Empty the app's own tables between steps that boot unrelated configs on one
// database (a boot refuses to drop a table that still holds rows)
export { emptyAppTables } from './fixtures/app-tables'
// E-signature harness: an RFC 3161 TSA double, a Twilio-style SMS double, and
// the PDF intake corpus. Each double is one server per test on an ephemeral
// loopback port: start it, hand its `url` to the engine, `stop()` it after.
/** @public Awaiting the signature specs that seal and timestamp (`specs/signatures/`). */
export {
  startTsaDouble,
  type TsaDouble,
  type TsaMode,
  type TsaRequestRecord,
} from './fixtures/tsa-double'
/** @public Awaiting the registration-control specs' "the stranger got nothing" reads. */
export { waitForBackgroundDrain } from './fixtures/background-runs'
/** @public Awaiting the SMS verification specs (`specs/signatures/`). */
export {
  startSmsDouble,
  type SmsDouble,
  type SmsMessage,
  type SmsMode,
} from './fixtures/sms-double'
// File-transfer doubles: TYPES only. The values are reached through the
// `sftpDouble` / `ftpDouble` fixtures, which import their modules on first use;
// a value re-export here would load `ssh2` into every spec file.
/** @public Awaiting the file-transfer step specs (`specs/automations/`, SFTP). */
export type {
  SftpAccount,
  SftpDouble,
  SftpDoubleOptions,
  SftpFailureKind,
  SftpOp,
} from './fixtures/sftp-double'
/** @public Awaiting the file-transfer step specs (`specs/automations/`, FTP and FTPS). */
export type {
  FtpDouble,
  FtpDoubleOptions,
  FtpFailureKind,
  FtpOp,
  FtpTlsMode,
} from './fixtures/ftp-double'
/** @public Shared by the two file-transfer doubles. */
export type {
  FileTransferAccount,
  RecordedOperation,
  RecordedSession,
  SeedFiles,
  TreeStat,
} from './fixtures/file-transfer-tree'
/** @public Awaiting the document intake specs (`specs/signatures/`). */
export {
  PDF_CORPUS,
  PDF_CORPUS_NAMES,
  pdfCorpus,
  type PdfCorpusName,
} from './fixtures/pdf-corpus/corpus'
export type {
  ServerFixtures,
  AuthResult,
  SignUpData,
  SignInData,
  ApiKeyResult,
  ApiKeyCreateData,
  ApiKey,
  TwoFactorSetupResult,
  TwoFactorVerifyResult,
  AdminCreateUserData,
  AdminUserResult,
} from './fixtures/types'
