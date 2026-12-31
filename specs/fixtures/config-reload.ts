/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A server started from a config FILE with the watcher on, and two verbs that
 * edit that file the way an operator (or their AI) does.
 *
 * `startServerWithSchema` boots from `APP_SCHEMA`, an environment variable the
 * watcher cannot follow, so no spec built on it can reach the reload path:
 * `src/infrastructure/server/server-reload.ts`, `src/cli/commands/reload-*.ts`
 * and whatever a reload re-runs (the configuration-applied trigger, a page's
 * password gate, a counter kept across the swap). This fixture writes the app
 * to `<tmp>/app.json`, starts `sovrium start <file> --watch`, and exposes:
 *
 * - `reloadSchema(app)`: write the new config atomically, wait until the
 *   instance says it APPLIED it, and return the new config hash. "Applied" is
 *   read from two independent channels that must agree: the status file
 *   (`<SOVRIUM_LOCK_DIR>/status.json`, whose `lastReload` changes only once a
 *   save has a verdict) and the `X-Sovrium-Config` header of a live response,
 *   which only ever names a config the server accepted. Never a `[watch]` log
 *   line: for a `.ts` root that line is printed while Bun's module cache still
 *   serves the old graph (`specs/cli/starting-server/watch-config-graph.spec.ts`).
 * - `expectReloadRefused(app, message)`: write a config the instance must
 *   refuse, wait for the verdict, and assert that the save was refused with
 *   `message` (a substring or a RegExp, matched against the published findings
 *   and the journal text printed since the write) and that the PREVIOUS config
 *   keeps serving (same `X-Sovrium-Config`, health answering 200).
 *
 * The config file is JSON, written with `JSON.stringify` of the app exactly as a
 * spec declares it, after the same harness sign-up policy `startServerWithSchema`
 * applies (`./auth-policy`).
 *
 * Cost: one boot, plus one reload per call (a hot swap is tens of milliseconds,
 * a restart-class save a full boot). When to use it:
 * `docs/architecture/testing-strategy/21-multi-process-and-reload-fixtures.md`.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '@/specs/fixtures'
import { applyHarnessAuthPolicy } from './auth-policy'
import { awaitCliServerReady } from './cli-server-readiness'
import { generateSqliteFilePath } from './database'
import { lendDatabase } from './database-loan'
import { announceStartedDatabase, bootEngine } from './default-database'
import { eventually, writeFileAtomically } from './process-group-core'
import {
  ServerLogBuffer,
  buildServerEnv,
  clientHostForServerEnv,
  createServerDataDir,
  generateTestDatabaseName,
  getTemplateManager,
  stopServer,
  stopServerGracefully,
  type AdminBootstrapOptions,
} from './server'
import { sovriumArgv, type ServerRuntime } from './spawn-sovrium'
import type { AppEncoded } from '@/domain/models/app'
import type { TestInfo } from '@playwright/test'

/** The fields of `status.json` this fixture reads, read defensively. */
interface StatusDocument {
  readonly seq?: number
  readonly state?: string
  readonly configHash?: string
  readonly lastReload?: {
    readonly at?: string
    readonly kind?: string
    readonly outcome?: string
    readonly phase?: string
    readonly durationMs?: number
    readonly findings?: readonly { readonly path?: string; readonly message?: string }[]
  }
}

/** What `reloadSchema` returns. */
export interface ReloadApplied {
  /** The hash the server now publishes as `X-Sovrium-Config`. */
  readonly configHash: string
  /** `hot` (swapped into the live listener) or `restart` (rebooted in-process). */
  readonly kind: string | undefined
  readonly durationMs: number | undefined
}

/** What `expectReloadRefused` returns. */
export interface ReloadRefused {
  /** `kept` (nothing was torn down) or `rolled-back` (the previous config was rebooted). */
  readonly outcome: string
  readonly phase: string | undefined
  readonly findings: readonly { readonly path?: string; readonly message?: string }[]
}

export interface ReloadableServer {
  readonly url: string
  readonly port: number
  readonly pid: number
  /** The watched file. Write it yourself only to test the watcher itself. */
  readonly configPath: string
  /** The config hash serving now. */
  readonly configHash: () => string
  /** Everything the CLI printed so far. */
  readonly output: () => string
  readonly reloadSchema: (
    app: AppEncoded,
    options?: { readonly timeoutMs?: number }
  ) => Promise<ReloadApplied>
  readonly expectReloadRefused: (
    app: AppEncoded,
    message: string | RegExp,
    options?: { readonly timeoutMs?: number }
  ) => Promise<ReloadRefused>
  /** The graceful stop, by PID, waiting for the exit (`stopServerGracefully`). Teardown stops it too. */
  readonly stop: () => Promise<void>
}

export interface ReloadableServerOptions {
  /** `postgres` (default, a database of the test's own) or `sqlite` (a file). */
  readonly databaseEngine?: 'postgres' | 'sqlite'
  readonly env?: Readonly<Record<string, string>>
  readonly adminBootstrap?: AdminBootstrapOptions
  readonly authPolicy?: 'harness' | 'engine'
  readonly useStorage?: boolean
  readonly useAi?: boolean
  /** Boot budget. Default 30 s on CI, 20 s locally, as every spawned server. */
  readonly bootTimeoutMs?: number
  readonly runtime?: ServerRuntime
}

/** A reload is a few seconds at worst; the budget is for a loaded sweep. */
const DEFAULT_RELOAD_TIMEOUT_MS = 30_000

const readStatus = async (path: string): Promise<StatusDocument | undefined> => {
  try {
    return JSON.parse(await readFile(path, 'utf-8')) as StatusDocument
  } catch {
    return undefined
  }
}

/** The `X-Sovrium-Config` a live response carries, or `undefined` if none answered. */
const servedConfigHash = async (url: string): Promise<string | undefined> => {
  const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) return undefined
  return response.headers.get('x-sovrium-config') ?? undefined
}

const serialise = (app: AppEncoded, policy: ReloadableServerOptions['authPolicy']): string =>
  `${JSON.stringify(applyHarnessAuthPolicy(app, policy), null, 2)}\n`

/** What the fixture hands its boot: the test, its runtime pin, and the teardown list. */
interface FixtureContext {
  readonly testInfo: TestInfo
  readonly serverRuntime: ServerRuntime
  readonly cleanups: (() => Promise<void>)[]
}

const atomicFs = {
  writeFile: (path: string, content: string) => writeFile(path, content, 'utf-8'),
  rename,
}

/** The published findings, one per line, for a failure message or a match. */
const findingsText = (status: StatusDocument): string =>
  (status.lastReload?.findings ?? [])
    .map((finding) => `${finding.path ?? ''}: ${finding.message ?? ''}`)
    .join('\n')

/**
 * The failure for a save that got no verdict, saying whether the watcher
 * noticed it at all.
 *
 * The two causes call for different readers. A save the watcher reported (`Config
 * changed`) but never answered points at the reload path. A save it never reported
 * points at the platform watcher: on macOS every `fs.watch` event comes from
 * `fseventsd`, and with that daemon saturated an atomic save can go unreported for the
 * whole budget while the server's 5 s re-check window has already closed. A longer
 * budget does not help that case; the event never arrives.
 */
const unansweredSaveMessage = (error: unknown, printed: string): string => {
  const reason = error instanceof Error ? error.message : String(error)
  const noticed = printed.includes('Config changed')
  return noticed
    ? `${reason}\nThe watcher reported the save but published no verdict. Printed since the save:\n${printed}`
    : `${reason}\nThe watcher never reported the save (no "Config changed" line since it). ` +
        'On macOS that is fseventsd not delivering the event: check its CPU ' +
        '(`ps -o pcpu= -p $(pgrep -x fseventsd)`) before suspecting the reload path.' +
        (printed === '' ? '' : `\nPrinted since the save:\n${printed}`)
}

async function bootReloadableServer(
  app: AppEncoded,
  options: ReloadableServerOptions,
  context: FixtureContext
): Promise<ReloadableServer> {
  const { testInfo, serverRuntime, cleanups } = context
  const configDir = await mkdtemp(join(tmpdir(), 'sovrium-reload-'))
  cleanups.push(() => rm(configDir, { recursive: true, force: true }))
  const configPath = join(configDir, 'app.json')
  const initial = serialise(app, options.authPolicy)
  await writeFile(configPath, initial, 'utf-8')

  const dataDir = await createServerDataDir()
  cleanups.push(() => rm(dataDir, { recursive: true, force: true }))

  const database = await (async (): Promise<{
    url?: string
    name?: string
    sqlitePath?: string
  }> => {
    if (bootEngine(testInfo, options) === 'sqlite') {
      const sqlitePath = generateSqliteFilePath(testInfo)
      cleanups.push(() => rm(sqlitePath, { force: true }))
      return { sqlitePath }
    }
    const templateManager = await getTemplateManager()
    const name = generateTestDatabaseName(testInfo)
    const url = await templateManager.duplicateTemplate(name)
    cleanups.push(() => templateManager.dropTestDatabase(name))
    return { url, name }
  })()
  // Lent, never set: the test reads and seeds this server's database, even after a
  // default server (a spec seeds the reloadable one that way), and a server started
  // later or this fixture's teardown gives the test back what it had. Set for good, the
  // fields would outlive this server.
  const endLoan = lendDatabase(testInfo, database, { overServer: true })
  cleanups.push(async () => endLoan())

  const built = await buildServerEnv({}, database.url, options.adminBootstrap, undefined, {
    env: { ...options.env },
    dataDir,
    useStorage: options.useStorage,
    useAi: options.useAi,
    sqlitePath: database.sqlitePath,
  })
  cleanups.push(() => rm(built.lockDir, { recursive: true, force: true }))
  // The config comes from the FILE: an `APP_SCHEMA` beside it would be a second
  // source the watcher never follows.
  const { APP_SCHEMA: _inline, APP_SCHEMA_FILE: _file, ...env } = built.env
  const statusPath = join(built.lockDir, 'status.json')

  const runtime = options.runtime ?? serverRuntime
  const child = spawn(...sovriumArgv(['start', configPath, '--watch'], { runtime }), {
    env,
    stdio: 'pipe',
    detached: true,
  })
  cleanups.push(() => stopServer(child))
  const log = new ServerLogBuffer()
  child.stdout?.on('data', (data: Buffer) => log.append('stdout', data))
  child.stderr?.on('data', (data: Buffer) => log.append('stderr', data))
  cleanups.push(async () => {
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach('reloadable-server.log', {
        body: log.format(),
        contentType: 'text/plain',
      })
    }
  })

  const host = clientHostForServerEnv(env)
  const port = await awaitCliServerReady({
    child,
    output: () => log.text(),
    host,
    timeoutMs: options.bootTimeoutMs ?? (process.env.CI ? 30_000 : 20_000),
  })
  const url = `http://${host}:${port}`
  announceStartedDatabase(env.DATABASE_URL)

  // Ready means watching AND published: the first save must find both.
  const booted = await eventually(() => readStatus(statusPath), {
    description: `the watcher is armed and ${statusPath} names the booted config`,
    until: (status) =>
      log.text().includes('[watch] Watching') &&
      typeof status?.configHash === 'string' &&
      status.configHash !== '',
    timeoutMs: 10_000,
  })

  const state = {
    configHash: booted?.configHash ?? '',
    lastWritten: initial,
    lastAttemptSucceeded: true,
  }

  /** Write `app`, then wait for the verdict on THIS save. */
  const saveAndAwaitVerdict = async (
    next: AppEncoded,
    timeoutMs: number
  ): Promise<{ readonly status: StatusDocument; readonly printed: string }> => {
    const content = serialise(next, options.authPolicy)
    // The watcher deliberately ignores a rewrite of the bytes already running
    // (`readGraphSignature`), so waiting for its verdict would only time out.
    if (content === state.lastWritten && state.lastAttemptSucceeded) {
      throw new Error(
        'This config is byte-identical to the one serving: the watcher treats the save as a no-op ' +
          'and publishes no verdict. Change something, or do not reload.'
      )
    }
    const before = await readStatus(statusPath)
    const printedBefore = log.text().length
    await writeFileAtomically(configPath, content, atomicFs)
    state.lastWritten = content
    const status = await eventually(() => readStatus(statusPath), {
      description: `a verdict on the save of ${configPath} in ${statusPath}`,
      until: (current) =>
        current?.lastReload?.at !== undefined &&
        current.lastReload.at !== before?.lastReload?.at &&
        (current.seq ?? 0) > (before?.seq ?? 0),
      timeoutMs,
      intervalMs: 100,
    }).catch((error: unknown) => {
      throw new Error(unansweredSaveMessage(error, log.text().slice(printedBefore)))
    })
    if (status === undefined) throw new Error(`${statusPath} vanished`)
    return { status, printed: log.text().slice(printedBefore) }
  }

  const reloadSchema: ReloadableServer['reloadSchema'] = async (next, reloadOptions) => {
    const timeoutMs = reloadOptions?.timeoutMs ?? DEFAULT_RELOAD_TIMEOUT_MS
    const { status, printed } = await saveAndAwaitVerdict(next, timeoutMs)
    const outcome = status.lastReload?.outcome
    if (outcome !== 'success') {
      state.lastAttemptSucceeded = false
      throw new Error(
        `The reload was not applied (outcome: ${String(outcome)}, phase: ${String(status.lastReload?.phase)}).\n` +
          `Findings:\n${findingsText(status) || '(none)'}\nPrinted since the save:\n${printed}`
      )
    }
    state.lastAttemptSucceeded = true
    const configHash = status.configHash ?? ''
    // The second channel: a live response must carry the hash the file names.
    await eventually(() => servedConfigHash(url), {
      description: `a response from ${url} carrying X-Sovrium-Config ${configHash}`,
      until: (served) => served === configHash,
      timeoutMs,
    })
    state.configHash = configHash
    return { configHash, kind: status.lastReload?.kind, durationMs: status.lastReload?.durationMs }
  }

  const expectReloadRefused: ReloadableServer['expectReloadRefused'] = async (
    next,
    message,
    refusalOptions
  ) => {
    const timeoutMs = refusalOptions?.timeoutMs ?? DEFAULT_RELOAD_TIMEOUT_MS
    const previousHash = state.configHash
    const { status, printed } = await saveAndAwaitVerdict(next, timeoutMs)
    const outcome = status.lastReload?.outcome ?? 'unknown'
    if (outcome === 'success') {
      state.lastAttemptSucceeded = true
      state.configHash = status.configHash ?? state.configHash
      throw new Error(
        `The reload was ACCEPTED (config ${state.configHash}); a refusal was expected.`
      )
    }
    state.lastAttemptSucceeded = false
    if (outcome !== 'kept' && outcome !== 'rolled-back') {
      throw new Error(
        `The reload was refused but the server is ${outcome}: the previous config is NOT serving.\n${printed}`
      )
    }
    const haystack = `${findingsText(status)}\n${printed}`
    const matched =
      typeof message === 'string' ? haystack.includes(message) : message.test(haystack)
    if (!matched) {
      throw new Error(
        `The reload was refused, but not with ${String(message)}.\nFindings:\n` +
          `${findingsText(status) || '(none)'}\nPrinted since the save:\n${printed}`
      )
    }
    const served = await servedConfigHash(url)
    if (served !== previousHash) {
      throw new Error(
        `After the refused save the server answers with X-Sovrium-Config ${String(served)}, ` +
          `not the previous ${previousHash}.`
      )
    }
    return {
      outcome,
      phase: status.lastReload?.phase,
      findings: status.lastReload?.findings ?? [],
    }
  }

  return {
    url,
    port,
    pid: child.pid ?? -1,
    configPath,
    configHash: () => state.configHash,
    output: () => log.text(),
    reloadSchema,
    expectReloadRefused,
    stop: () => stopServerGracefully(child),
  }
}

/**
 * `test` with `startReloadableServer`. Import it instead of the suite's `test`
 * in a file that edits the config of a running server; `expect` still comes
 * from `@/specs/fixtures`. Combine with `./process-group` through Playwright's
 * `mergeTests` when a spec needs both.
 *
 * @example
 * ```typescript
 * import { expect } from '@/specs/fixtures'
 * import { test } from '@/specs/fixtures/config-reload'
 *
 * test('the gate closes on reload', async ({ startReloadableServer, request }) => {
 *   const server = await startReloadableServer(appWithPassword('first-password'))
 *   await server.reloadSchema(appWithPassword('second-password'))
 *   await server.expectReloadRefused(appWithPassword('short'), 'at least 12 characters')
 * })
 * ```
 */
export const test = base.extend<{
  readonly startReloadableServer: (
    app: AppEncoded,
    options?: ReloadableServerOptions
  ) => Promise<ReloadableServer>
}>({
  startReloadableServer: async ({ serverRuntime }, use, testInfo) => {
    const cleanups: (() => Promise<void>)[] = []
    await use((app, options) =>
      bootReloadableServer(app, options ?? {}, { testInfo, serverRuntime, cleanups })
    )
    for (const cleanup of cleanups.toReversed()) {
      await cleanup().catch((error: unknown) => {
        console.warn(`[e2e-fixture] reloadable server teardown: ${String(error)}`)
      })
    }
  },
})
