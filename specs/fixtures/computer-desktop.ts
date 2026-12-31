/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `startDesktopEngine`: a spec plays the desktop app for one engine (ADR-115 D8).
 *
 * The engine is spawned the way the desktop shell spawns it: with the desktop marker
 * (`SOVRIUM_INSTALL_METHOD=desktop`), with `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, and with
 * its stdin and stdout held by the caller. The fixture then speaks the D4 protocol on
 * those pipes as the shell does: it writes `hello` with a fresh per-spawn key as the
 * first stdin frame, sends `grants`, reads every stdout line, answers each keyed
 * `request` the way the spec says, and records what it saw. The real channel code of the
 * engine runs; nothing test-only enters `src/` for this half.
 *
 * The engine-run host operations (`keepAwake`, `print`, `status`) never reach the
 * desktop, so the fixture also turns on the engine's recorder seam
 * (`SOVRIUM_TEST_COMPUTER_HOST`, a directory of the test's own): the engine
 * writes each call it would have made to the OS into `calls.jsonl` and answers it
 * from `answers.json`. No spec ever sleeps a real machine or prints a page.
 *
 * Loopback only. The engine honours the recorder seam only while it binds a
 * loopback address (as `SOVRIUM_TEST_RESOLVE_HOST`), and this fixture refuses a
 * spec env that would bind or publish anything else, so neither half can be
 * pointed at a deployment.
 *
 * Usage:
 *
 * ```ts
 * import { expect } from '@/specs/fixtures'
 * import { test, desktopAnswers } from '@/specs/fixtures/computer-desktop'
 *
 * test('notify asks the desktop app', async ({ startDesktopEngine }) => {
 *   const desktop = await startDesktopEngine(app)
 *   // … start the automation through the API …
 *   const shown = await desktop.waitForRequest('notify')
 *   expect(shown.args).toEqual({ title: 'Invoice 12 paid', body: 'ACME paid 1200 EUR.' })
 *   expect(desktop.violations()).toEqual([])
 * })
 * ```
 *
 * Isolation. The engine gets its own database (a SQLite file, or a PostgreSQL
 * database with `databaseEngine: 'postgres'`), its own data, lock and recorder
 * directories and its own port. The desktop marker, `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE`
 * and the seam variable live in the child's env only, never in `process.env`.
 * The database is LENT to the test (the `testInfo` fields `executeQuery` and the
 * auth helpers read) only while no server runs in it, so a desktop-only spec can
 * still read what the engine wrote, after it exited too. Once a server is up it
 * is not lent, and a server started later takes it back (`startServerWithSchema`
 * calls the release hook before it provisions). So a test may start a desktop
 * engine and a server in either order: `executeQuery`, `createAuthenticatedAdmin`
 * and the other auth helpers then reach the server's database, and the desktop
 * engine is reached through its `url` (sign in there, as `ownerApi` in the
 * computer specs does). Stopping or crashing the engine, or a failing test,
 * changes nothing shared; teardown ends the loan and removes what the fixture made.
 *
 * Offered operations. By default `hello` offers every desktop op (`notify`,
 * `open`, `clipboard`) whatever the OS. The real shell is leaner: on macOS it
 * offers `open` and `clipboard`, plus `notify` from an app bundle, and nothing
 * elsewhere (`desktop/src-tauri/src/computer.rs`, `offered_ops`). The default stays
 * generous because the fake plays the D4 contract, not one build of the shell: a
 * spec of what the engine does with an offered op must pass on the Linux runner
 * too. A spec of the lean case says so explicitly, with `ops: []` or
 * `ops: ['open']`, as `access.spec.ts` does.
 *
 * Folders. `folders: ['invoices']` binds each name to a fresh temporary folder
 * of the test's own before the engine starts, and `bindFolder(name)` binds one
 * while it runs; `unbindFolder(name)` revokes it. Like the real shell, the
 * fixture sends the whole set as a `grants` frame right after `hello` (an empty
 * set included) and again on every change, with real paths (`/private/var/...`
 * on macOS, never the `/var` link). `folderPath`, `putFile` and `readFile`
 * reach a bound folder's content; every folder is removed at teardown. With
 * `hello: 'manual'` nothing is sent before `sendHello`: send the set yourself
 * with `sendGrants(desktop.grants())`.
 *
 * `open`. A file target is resolved against the current grants exactly as the
 * shell resolves it (`resolveOpenFile`, `desktop/src-tauri/src/folder_grants.rs`):
 * an unbound name, a missing folder or file, a link, a path out of the folder
 * or a type off the allowlist is refused with the shell's code before the
 * spec's answer policy is asked. Those refusals are not contract breaches (the
 * engine checks first, and a file may change in between), so they add no
 * violation. `opened()` lists what the fake opened (answered `ok`), with the
 * real path of each file.
 *
 * `clipboard`. A text is checked against the shell's caps (present, text, 1 to
 * 100,000 characters) before the spec's answer policy is asked, and a breach is
 * a contract violation, as for every request: the engine checks first, and the
 * shell never cuts a text. `copied()` lists the texts the fake put on its
 * clipboard (answered `ok`), in arrival order; the last is what a paste gives.
 * Nothing in the fake reads a clipboard, the machine's or its own: ADR-115 D10.
 *
 * Project folder. The real shell names the app's project folder to the engine
 * (`SOVRIUM_PROJECT_DIR`), and the engine refuses a grant that holds it or
 * sits inside it (ADR-115 D5). `project: true` makes a fresh folder of the
 * test's own and names it the same way; `projectDir` is its real path, and
 * `bindProjectFolder(name, path?)` binds `name` to it or to a folder inside it
 * (made on the way), so a spec can send the grant the engine must drop.
 *
 * The pure half (framing, classification, caps, the seam files) is
 * `./computer-desktop-core`, unit-tested on its own; the self-test spec is
 * `specs/fixtures/self-test/computer-desktop.spec.ts`.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test as base } from '@/specs/fixtures'
import { applyHarnessAuthPolicy, type AuthPolicy } from './auth-policy'
import { awaitCliServerReady } from './cli-server-readiness'
import {
  DESKTOP_OPS,
  HOST_ANSWERS_FILE,
  HOST_CALLS_FILE,
  HOST_RECORDER_VAR,
  checkHostAnswer,
  classifyEngineLine,
  createLineSplitter,
  desktopArgRefusal,
  encodeFrame,
  generateChannelKey,
  grantsFrame,
  helloFrame,
  holdStretches,
  isFolderName,
  isPlainRelativePath,
  parseHostCalls,
  rawLine,
  replyFrame,
  resolveOpenFile,
  type ComputerFailureCode,
  type ContractViolation,
  type DesktopAnswer,
  type DesktopOp,
  type DesktopOs,
  type FolderGrant,
  type HoldStretch,
  type HostAnswers,
  type HostCall,
  type RecordedHostOp,
} from './computer-desktop-core'
import { generateSqliteFilePath } from './database'
import { lendDatabase } from './database-loan'
import { announceStartedDatabase } from './default-database'
import { eventually } from './process-group-core'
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
import type { TestInfo } from '@playwright/test'

export type { DesktopAnswer, FolderGrant, HostAnswers, HostCall, HoldStretch }

/** Ready-made answers for {@link DesktopEngineOptions.answer}. */
export const desktopAnswers = {
  ok: { kind: 'ok' } as DesktopAnswer,
  silent: { kind: 'silent' } as DesktopAnswer,
  refuse: (code: ComputerFailureCode, message?: string): DesktopAnswer => ({
    kind: 'refuse',
    code,
    message,
  }),
} as const

/** One request the engine sent the desktop, as the fake received it. */
export interface DesktopRequest {
  readonly id: string
  readonly op: string
  readonly args: Readonly<Record<string, unknown>>
  /** Milliseconds since the spawn. */
  readonly receivedAt: number
  /** What the fake answered (a cap refusal included), once it has. */
  readonly answer: () => DesktopAnswer | undefined
  /** For an `open` of a file the fake found in its grants: the file's real path. */
  readonly file: () => string | undefined
}

/** One thing the fake desktop opened: an `open` request it answered `ok`. */
export interface OpenedTarget {
  readonly id: string
  /** The address, for an `open` of a web or email address. */
  readonly url?: string
  /** The folder name and the path in it, for an `open` of a file. */
  readonly folder?: string
  readonly path?: string
  /** The file's real path, for an `open` of a file. */
  readonly file?: string
}

/** One text the fake desktop put on its clipboard: a `clipboard` request it answered `ok`. */
export interface CopiedText {
  readonly id: string
  readonly text: string
  /** In characters (Unicode code points), as the caps count them. */
  readonly length: number
}

/** Decides how the fake answers one request. May be async, to answer late. */
export type DesktopAnswerPolicy = (
  request: DesktopRequest
) => DesktopAnswer | Promise<DesktopAnswer>

export interface DesktopEngineOptions {
  /** `sqlite` (default, a file of the test's own) or `postgres` (a database of its own). */
  readonly databaseEngine?: 'sqlite' | 'postgres'
  /** Extra env, laid over the fixture's. May not move the bind off loopback. */
  readonly env?: Readonly<Record<string, string>>
  /** Sets `SOVRIUM_COMPUTER_ACCESS`; unset by default, as the shell leaves it. */
  readonly access?: 'on' | 'off'
  /**
   * `at-spawn` (default): `hello` is the first stdin frame, written right after
   * the spawn, as the shell does. `manual`: nothing is sent until the spec calls
   * {@link DesktopEngine.sendHello}, to test the engine's 2-second wait.
   */
  readonly hello?: 'at-spawn' | 'manual'
  /**
   * What `hello` says the desktop executes. Default: every desktop op
   * (`notify`, `open`, `clipboard`), on every OS: generous on purpose, see the
   * header. Pass `[]` (or `['notify', 'open']` with `os: 'macos'`) to play the real shell.
   */
  readonly ops?: readonly DesktopOp[]
  /** What `hello` says the OS is. Default: this machine's. */
  readonly os?: DesktopOs
  /**
   * Folder names to bind to fresh temporary folders before the spawn; they go
   * in the `grants` frame that follows `hello`. Default: none.
   */
  readonly folders?: readonly string[]
  /**
   * Grants with paths of the spec's choosing (a folder that is not there, a
   * file), sent with {@link folders} after `hello`. Default: none.
   */
  readonly grants?: readonly FolderGrant[]
  /**
   * Make a project folder of the test's own and name it to the engine as the
   * shell does (`SOVRIUM_PROJECT_DIR`). Default: none, as under `sovrium start`.
   */
  readonly project?: boolean
  /** How to answer requests. Default: every request succeeds. */
  readonly answer?: DesktopAnswerPolicy
  /** What the recorder seam answers, by operation. Default: `DEFAULT_HOST_ANSWERS` (`./computer-desktop-core`). */
  readonly hostAnswers?: HostAnswers
  readonly adminBootstrap?: AdminBootstrapOptions
  readonly authPolicy?: AuthPolicy
  readonly useStorage?: boolean
  readonly useAi?: boolean
  /** Boot budget. Default 30 s on CI, 20 s locally, as every spawned server. */
  readonly bootTimeoutMs?: number
  readonly runtime?: ServerRuntime
}

export interface DesktopEngine {
  readonly url: string
  readonly port: number
  readonly pid: number
  /** The per-spawn key the fake chose. Never needed by a product assertion. */
  readonly key: string
  /** The recorder seam directory (`SOVRIUM_TEST_COMPUTER_HOST`). */
  readonly hostDir: string
  /** The project folder's real path, with `project: true`; else `undefined`. */
  readonly projectDir: string | undefined

  // ── desktop → engine ──
  /** Send `hello` (only with `hello: 'manual'`; a second hello is a protocol test). */
  readonly sendHello: (override?: {
    readonly ops?: readonly DesktopOp[]
    readonly os?: DesktopOs
  }) => void
  /** Send `grants`: the whole set, replacing the last one (the fake's own included). */
  readonly sendGrants: (folders: readonly FolderGrant[]) => void
  /** Bind `name` to a fresh temporary folder and send the whole set. */
  readonly bindFolder: (name: string) => Promise<FolderGrant>
  /**
   * Bind `name` to the project folder itself, or to `path` inside it (made on
   * the way), and send the whole set: a grant the engine must refuse. Throws
   * without `project: true`.
   */
  readonly bindProjectFolder: (name: string, path?: string) => Promise<FolderGrant>
  /** Revoke `name` and send the whole set. Its folder stays until teardown. */
  readonly unbindFolder: (name: string) => void
  /** The set the fake last sent (or sends right after `hello`). */
  readonly grants: () => readonly FolderGrant[]
  /** The real path `name` is bound to. Throws for an unbound name. */
  readonly folderPath: (name: string) => string
  /** Write a file into a bound folder (parents made); resolves with its real path. */
  readonly putFile: (
    name: string,
    path: string,
    content: string | Uint8Array,
    options?: { readonly mode?: number }
  ) => Promise<string>
  /** Read a file of a bound folder, or `undefined` when it is not there. */
  readonly readFile: (name: string, path: string) => Promise<Buffer | undefined>
  /** Write any line on stdin, unchecked: an unkeyed frame, an oversize line. */
  readonly sendRaw: (line: string) => void
  /** Change how later requests are answered. */
  readonly setAnswer: (policy: DesktopAnswerPolicy) => void
  /** Close stdin, as the shell going away does; resolves with the exit code. */
  readonly disappear: (timeoutMs?: number) => Promise<number | null>

  // ── engine → desktop ──
  /** Every keyed, well-formed request so far, in arrival order. */
  readonly requests: () => readonly DesktopRequest[]
  /** The next request matching `match` (an op name or a predicate), past or future. */
  readonly waitForRequest: (
    match: string | ((request: DesktopRequest) => boolean),
    options?: { readonly timeoutMs?: number; readonly after?: number }
  ) => Promise<DesktopRequest>
  /** Every `open` the fake answered `ok`, in arrival order. */
  readonly opened: () => readonly OpenedTarget[]
  /** Every `clipboard` text the fake answered `ok`, in arrival order. */
  readonly copied: () => readonly CopiedText[]
  /** Every `folders` frame's names, in arrival order. */
  readonly folders: () => readonly (readonly string[])[]
  /** Resolves with the first `folders` frame satisfying `until` (default: any). */
  readonly waitForFolders: (
    until?: (names: readonly string[]) => boolean,
    options?: { readonly timeoutMs?: number }
  ) => Promise<readonly string[]>
  /**
   * Every breach of the D4 contract the fake saw: a frame before hello, a
   * malformed or oversize line, a request outside its caps or its offered ops.
   * A spec of correct behaviour ends with `expect(desktop.violations()).toEqual([])`.
   */
  readonly violations: () => readonly ContractViolation[]
  /** Frames carrying another key or none: never acted on, as the shell does. */
  readonly unkeyedLines: () => readonly string[]
  /** stdout lines that are not frames: under the marker, log text belongs on stderr. */
  readonly strayStdout: () => readonly string[]
  /** Everything on stderr so far. */
  readonly stderr: () => string
  /** stdout and stderr interleaved, for failure messages. */
  readonly output: () => string

  // ── the recorder seam ──
  /** Every engine-run host call recorded so far. Throws when the seam wrote a bad line. */
  readonly hostCalls: () => Promise<readonly HostCall[]>
  /** Wait for a recorded call matching `match` (an op or a predicate). */
  readonly waitForHostCall: (
    match: RecordedHostOp | ((call: HostCall) => boolean),
    options?: { readonly timeoutMs?: number }
  ) => Promise<HostCall>
  /** The keepAwake holds, each take paired with its release. */
  readonly holds: () => Promise<readonly HoldStretch[]>
  /** Replace what the recorder answers from the next call on. */
  readonly setHostAnswers: (answers: HostAnswers) => Promise<void>

  /** The graceful stop, by PID, waiting for the exit (`stopServerGracefully`). Teardown stops it too. */
  readonly stop: () => Promise<void>
  /** SIGKILL by PID, no shutdown hook: a crash. */
  readonly crash: () => Promise<void>
}

const DEFAULT_WAIT_MS = 15_000

/**
 * The env keys that decide where the engine binds or what origin it publishes.
 * `HOSTNAME` is not one: the engine never reads it as the bind address.
 */
const BIND_KEYS = ['SOVRIUM_BIND_HOST', 'BASE_URL'] as const

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Refuse a spec env that would take the engine (and its seam) off loopback. */
const assertLoopbackOnly = (env: Readonly<Record<string, string>> | undefined): void => {
  for (const key of BIND_KEYS) {
    const value = env?.[key]
    if (value === undefined || value === '') continue
    const host = key === 'BASE_URL' && URL.canParse(value) ? new URL(value).hostname : value
    if (!LOOPBACK_HOSTS.has(host.toLowerCase()) && !host.startsWith('127.')) {
      throw new Error(
        `startDesktopEngine runs on loopback only: ${key}=${value} would take the engine and ` +
          `its recorder seam off it (ADR-115 D8).`
      )
    }
  }
  if (
    env?.[HOST_RECORDER_VAR] !== undefined ||
    env?.SOVRIUM_INSTALL_METHOD !== undefined ||
    env?.SOVRIUM_PROJECT_DIR !== undefined
  ) {
    throw new Error(
      `startDesktopEngine owns ${HOST_RECORDER_VAR}, SOVRIUM_INSTALL_METHOD and ` +
        `SOVRIUM_PROJECT_DIR; do not set them (pass project: true for the last).`
    )
  }
}

const thisOs = (): DesktopOs =>
  process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux'

/** Write `answers.json` atomically, so the engine never reads half of it. */
const writeHostAnswers = async (dir: string, answers: HostAnswers): Promise<void> => {
  for (const [op, answer] of Object.entries(answers)) {
    if (answer !== undefined) checkHostAnswer(op, answer)
  }
  const target = join(dir, HOST_ANSWERS_FILE)
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(answers, null, 2)}\n`, 'utf-8')
  await rename(temporary, target)
}

interface FixtureContext {
  readonly testInfo: TestInfo
  readonly serverRuntime: ServerRuntime
  readonly cleanups: (() => Promise<void>)[]
}

/** A promise for the first value `test` accepts, fed by {@link Waiters.offer}. */
interface Waiter<T> {
  readonly accepts: (value: T) => boolean
  readonly resolve: (value: T) => void
}

const createWaiters = <T>() => {
  let waiting: Waiter<T>[] = []
  return {
    offer: (value: T) => {
      const matched = waiting.filter((waiter) => waiter.accepts(value))
      waiting = waiting.filter((waiter) => !matched.includes(waiter))
      for (const waiter of matched) waiter.resolve(value)
    },
    wait: (
      seen: readonly T[],
      accepts: (value: T) => boolean,
      timeoutMs: number,
      explain: () => string
    ): Promise<T> => {
      const already = seen.find(accepts)
      if (already !== undefined) return Promise.resolve(already)
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting = waiting.filter((waiter) => waiter.resolve !== done)
          reject(new Error(explain()))
        }, timeoutMs)
        const done = (value: T) => {
          clearTimeout(timer)
          resolve(value)
        }
        waiting.push({ accepts, resolve: done })
      })
    },
  }
}

async function bootDesktopEngine(
  app: object,
  options: DesktopEngineOptions,
  context: FixtureContext
): Promise<DesktopEngine> {
  assertLoopbackOnly(options.env)
  const { testInfo, serverRuntime, cleanups } = context

  const hostDir = await mkdtemp(join(tmpdir(), 'sovrium-computer-host-'))
  cleanups.push(() => rm(hostDir, { recursive: true, force: true }))
  await writeHostAnswers(hostDir, options.hostAnswers ?? {})

  const dataDir = await createServerDataDir()
  cleanups.push(() => rm(dataDir, { recursive: true, force: true }))

  // Real path, as the shell names it: the engine compares grants through links.
  const projectDir =
    options.project === true
      ? await realpath(await mkdtemp(join(tmpdir(), 'sovrium-computer-project-')))
      : undefined
  if (projectDir !== undefined) {
    cleanups.push(() => rm(projectDir, { recursive: true, force: true }))
  }

  const database = await (async (): Promise<{
    url?: string
    name?: string
    sqlitePath?: string
  }> => {
    if (options.databaseEngine === 'postgres') {
      const templateManager = await getTemplateManager()
      const name = generateTestDatabaseName(testInfo)
      const url = await templateManager.duplicateTemplate(name)
      cleanups.push(() => templateManager.dropTestDatabase(name))
      return { url, name }
    }
    const sqlitePath = generateSqliteFilePath(testInfo)
    cleanups.push(() => rm(sqlitePath, { force: true }))
    return { sqlitePath }
  })()
  const endLoan = lendDatabase(testInfo, database)
  cleanups.push(async () => endLoan())

  const built = await buildServerEnv(
    applyHarnessAuthPolicy(app, options.authPolicy),
    database.url,
    options.adminBootstrap,
    undefined,
    {
      env: {
        ...options.env,
        SOVRIUM_INSTALL_METHOD: 'desktop',
        SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE: '1',
        [HOST_RECORDER_VAR]: hostDir,
        ...(projectDir === undefined ? {} : { SOVRIUM_PROJECT_DIR: projectDir }),
        ...(options.access === undefined ? {} : { SOVRIUM_COMPUTER_ACCESS: options.access }),
      },
      dataDir,
      useStorage: options.useStorage,
      useAi: options.useAi,
      sqlitePath: database.sqlitePath,
    }
  )
  cleanups.push(() => rm(built.lockDir, { recursive: true, force: true }))
  if (built.knowledgeDir !== undefined) {
    const knowledgeDir = built.knowledgeDir
    cleanups.push(() => rm(knowledgeDir, { recursive: true, force: true }))
  }

  const foldersRoot = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-computer-folders-')))
  cleanups.push(() => rm(foldersRoot, { recursive: true, force: true }))
  let folderCount = 0
  const makeFolder = async (name: string): Promise<FolderGrant> => {
    if (!isFolderName(name)) throw new Error(`"${name}" is not a folder name (ADR-115 D5)`)
    folderCount += 1
    const path = join(foldersRoot, `${name}-${folderCount}`)
    await mkdir(path)
    return { name, path }
  }
  const initialGrants: FolderGrant[] = [...(options.grants ?? [])]
  for (const name of options.folders ?? []) initialGrants.push(await makeFolder(name))

  const key = generateChannelKey()
  const offered = options.ops ?? DESKTOP_OPS
  const state: {
    helloSent: boolean
    policy: DesktopAnswerPolicy
    grants: readonly FolderGrant[]
  } = {
    helloSent: false,
    policy: options.answer ?? (() => desktopAnswers.ok),
    grants: initialGrants,
  }
  const requests: DesktopRequest[] = []
  const folderFrames: (readonly string[])[] = []
  const violations: ContractViolation[] = []
  const unkeyed: string[] = []
  const stray: string[] = []
  const requestWaiters = createWaiters<DesktopRequest>()
  const folderWaiters = createWaiters<readonly string[]>()
  const log = new ServerLogBuffer()
  let stderrText = ''
  const spawnedAt = Date.now()

  const child: ChildProcess = spawn(
    ...sovriumArgv([], { runtime: options.runtime ?? serverRuntime }),
    {
      env: built.env,
      stdio: 'pipe',
      detached: true,
    }
  )
  cleanups.push(() => stopServer(child))
  cleanups.push(async () => {
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach('desktop-engine.log', { body: log.format(), contentType: 'text/plain' })
      await testInfo.attach('desktop-engine.requests.json', {
        body: JSON.stringify(
          {
            requests: requests.map(({ answer, ...rest }) => ({ ...rest, answer: answer() })),
            violations,
          },
          null,
          2
        ),
        contentType: 'application/json',
      })
    }
  })

  // A pipe the engine closed (it exited) must not crash the worker on the next write.
  child.stdin?.on('error', () => {})

  const write = (line: string): void => {
    if (child.stdin === null || child.stdin.destroyed || child.stdin.writableEnded) {
      throw new Error(
        'The engine stdin is closed: the desktop has disappeared or the engine exited'
      )
    }
    child.stdin.write(line)
  }

  /** The shell's own file check of an `open`, after the argument check passed. */
  const fileRefusal = (
    request: DesktopRequest,
    record: { file?: string }
  ): DesktopAnswer | undefined => {
    const { folder, path } = request.args
    if (request.op !== 'open' || typeof folder !== 'string' || typeof path !== 'string') {
      return undefined
    }
    const found = resolveOpenFile(state.grants, folder, path)
    if (!found.ok) return desktopAnswers.refuse(found.code)
    record.file = found.file
    return undefined
  }

  const answerRequest = async (
    request: DesktopRequest,
    record: { answer?: DesktopAnswer; file?: string }
  ) => {
    const refusal = desktopArgRefusal(
      { v: 1, k: key, type: 'request', id: request.id, op: request.op, args: request.args },
      offered
    )
    const answer =
      refusal !== undefined
        ? (violations.push(refusal.violation), desktopAnswers.refuse(refusal.code))
        : (fileRefusal(request, record) ?? (await state.policy(request)))
    record.answer = answer
    const frame = replyFrame(key, request.id, answer)
    if (frame !== undefined && child.exitCode === null && child.signalCode === null) {
      write(encodeFrame(frame))
    }
  }

  const onLine = (line: string): void => {
    const read = classifyEngineLine(line, state.helloSent ? key : undefined)
    switch (read.kind) {
      case 'request': {
        const record: { answer?: DesktopAnswer; file?: string } = {}
        const request: DesktopRequest = {
          id: read.frame.id,
          op: read.frame.op,
          args: read.frame.args,
          receivedAt: Date.now() - spawnedAt,
          answer: () => record.answer,
          file: () => record.file,
        }
        requests.push(request)
        requestWaiters.offer(request)
        void answerRequest(request, record).catch((error: unknown) => {
          violations.push({ rule: 'answer-failed', detail: String(error) })
        })
        return
      }
      case 'folders':
        folderFrames.push(read.frame.names)
        folderWaiters.offer(read.frame.names)
        return
      case 'early':
        violations.push({ rule: 'frame-before-hello', detail: read.raw })
        return
      case 'unkeyed':
        unkeyed.push(read.raw)
        return
      case 'malformed':
        violations.push({ rule: 'malformed-frame', detail: `${read.reason}: ${read.raw}` })
        return
      case 'text':
        if (line.trim() !== '') stray.push(line)
        return
    }
  }

  const splitter = createLineSplitter({
    onLine,
    onOversize: (bytes) => violations.push({ rule: 'oversize-line', detail: `${bytes} bytes` }),
  })
  child.stdout?.on('data', (data: Buffer) => {
    log.append('stdout', data)
    splitter.push(data)
  })
  child.stdout?.on('end', () => splitter.end())
  child.stderr?.on('data', (data: Buffer) => {
    log.append('stderr', data)
    stderrText += data.toString()
  })

  const sendHello: DesktopEngine['sendHello'] = (override) => {
    write(
      encodeFrame(
        helloFrame(key, {
          os: override?.os ?? options.os ?? thisOs(),
          ops: override?.ops ?? offered,
        })
      )
    )
    state.helloSent = true
  }
  const sendGrants: DesktopEngine['sendGrants'] = (folders) => {
    const line = encodeFrame(grantsFrame(key, folders))
    state.grants = [...folders]
    write(line)
  }
  /** After a change: sent once `hello` is out; before it, the first `grants` carries it. */
  const changeGrants = (folders: readonly FolderGrant[]): void => {
    if (state.helloSent) sendGrants(folders)
    else state.grants = [...folders]
  }
  const boundPath = (name: string): string => {
    const grant = state.grants.find((candidate) => candidate.name === name)
    if (grant === undefined) throw new Error(`No folder is bound to "${name}" in this test.`)
    return grant.path
  }
  const inFolder = (name: string, path: string): string => {
    if (!isPlainRelativePath(path)) throw new Error(`"${path}" is not a plain relative path.`)
    return join(boundPath(name), ...path.split(/[\\/]/))
  }

  // As the shell does: `hello`, then the whole set of grants, an empty one included.
  if ((options.hello ?? 'at-spawn') === 'at-spawn') {
    sendHello()
    sendGrants(state.grants)
  }

  const host = clientHostForServerEnv(built.env)
  const port = await awaitCliServerReady({
    child,
    output: () => log.text(),
    host,
    timeoutMs: options.bootTimeoutMs ?? (process.env.CI ? 30_000 : 20_000),
  })
  announceStartedDatabase(built.env.DATABASE_URL)

  const readCalls = async (): Promise<readonly HostCall[]> => {
    const text = await readFile(join(hostDir, HOST_CALLS_FILE), 'utf-8').catch(() => '')
    const { calls, invalid } = parseHostCalls(text)
    if (invalid.length > 0) {
      throw new Error(
        `The recorder seam wrote ${invalid.length} line(s) that are not calls (ADR-115 D8):\n` +
          invalid.join('\n')
      )
    }
    return calls
  }

  return {
    url: `http://${host}:${port}`,
    port,
    pid: child.pid ?? -1,
    key,
    hostDir,
    projectDir,
    sendHello,
    sendGrants,
    sendRaw: (line) => write(rawLine(line)),
    bindFolder: async (name) => {
      const grant = await makeFolder(name)
      changeGrants([...state.grants.filter((candidate) => candidate.name !== name), grant])
      return grant
    },
    bindProjectFolder: async (name, path) => {
      if (projectDir === undefined) {
        throw new Error('bindProjectFolder needs startDesktopEngine(app, { project: true }).')
      }
      if (!isFolderName(name)) throw new Error(`"${name}" is not a folder name (ADR-115 D5)`)
      if (path !== undefined && !isPlainRelativePath(path)) {
        throw new Error(`"${path}" is not a plain relative path.`)
      }
      const target = path === undefined ? projectDir : join(projectDir, ...path.split(/[\\/]/))
      await mkdir(target, { recursive: true })
      const grant: FolderGrant = { name, path: await realpath(target) }
      changeGrants([...state.grants.filter((candidate) => candidate.name !== name), grant])
      return grant
    },
    unbindFolder: (name) =>
      changeGrants(state.grants.filter((candidate) => candidate.name !== name)),
    grants: () => [...state.grants],
    folderPath: boundPath,
    putFile: async (name, path, content, fileOptions) => {
      const target = inFolder(name, path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content)
      if (fileOptions?.mode !== undefined) await chmod(target, fileOptions.mode)
      return target
    },
    readFile: (name, path) => readFile(inFolder(name, path)).catch(() => undefined),
    setAnswer: (policy) => {
      state.policy = policy
    },
    disappear: async (timeoutMs = DEFAULT_WAIT_MS) => {
      if (child.exitCode !== null || child.signalCode !== null) return child.exitCode
      const exited = new Promise<number | null>((resolve) =>
        child.once('exit', (code) => resolve(code))
      )
      child.stdin?.end()
      const timedOut = new Promise<'timeout'>((resolve) =>
        setTimeout(() => resolve('timeout'), timeoutMs).unref()
      )
      const outcome = await Promise.race([exited, timedOut])
      if (outcome === 'timeout') {
        throw new Error(
          `The engine did not exit within ${timeoutMs}ms of its stdin closing.\n${log.format()}`
        )
      }
      return outcome
    },
    requests: () => [...requests],
    opened: () =>
      requests
        .filter((request) => request.op === 'open' && request.answer()?.kind === 'ok')
        .map((request): OpenedTarget => {
          const { url, folder, path } = request.args
          return typeof url === 'string'
            ? { id: request.id, url }
            : { id: request.id, folder: String(folder), path: String(path), file: request.file() }
        }),
    copied: () =>
      requests
        .filter((request) => request.op === 'clipboard' && request.answer()?.kind === 'ok')
        .map((request): CopiedText => {
          const text = String(request.args.text)
          return { id: request.id, text, length: [...text].length }
        }),
    waitForRequest: (match, waitOptions) => {
      const after = waitOptions?.after ?? -1
      const accepts = (request: DesktopRequest) =>
        request.receivedAt > after &&
        (typeof match === 'string' ? request.op === match : match(request))
      return requestWaiters.wait(requests, accepts, waitOptions?.timeoutMs ?? DEFAULT_WAIT_MS, () =>
        [
          `No desktop request matching ${typeof match === 'string' ? `op "${match}"` : 'the predicate'} arrived.`,
          `Requests: ${JSON.stringify(requests.map(({ id, op, args }) => ({ id, op, args })))}`,
          `Violations: ${JSON.stringify(violations)}`,
          `Unkeyed: ${unkeyed.length}, stray stdout lines: ${stray.length}`,
        ].join('\n')
      )
    },
    folders: () => [...folderFrames],
    waitForFolders: (until = () => true, waitOptions) =>
      folderWaiters.wait(
        folderFrames,
        until,
        waitOptions?.timeoutMs ?? DEFAULT_WAIT_MS,
        () => `No folders frame matched. Seen: ${JSON.stringify(folderFrames)}`
      ),
    violations: () => [...violations],
    unkeyedLines: () => [...unkeyed],
    strayStdout: () => [...stray],
    stderr: () => stderrText,
    output: () => log.text(),
    hostCalls: readCalls,
    waitForHostCall: async (match, waitOptions) => {
      const accepts = (call: HostCall) =>
        typeof match === 'string' ? call.op === match : match(call)
      const calls = await eventually(readCalls, {
        description: `a recorded host call matching ${typeof match === 'string' ? match : 'the predicate'} in ${hostDir}`,
        until: (seen) => seen.some(accepts),
        timeoutMs: waitOptions?.timeoutMs ?? DEFAULT_WAIT_MS,
        intervalMs: 100,
      })
      return calls.find(accepts) as HostCall
    },
    holds: async () => holdStretches(await readCalls()),
    setHostAnswers: (answers) => writeHostAnswers(hostDir, answers),
    stop: () => stopServerGracefully(child),
    crash: async () => {
      if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
      process.kill(child.pid, 'SIGKILL')
      await exited
    },
  }
}

/**
 * The suite's `test`, with `startDesktopEngine`. Each engine it starts, and every
 * temporary directory and database it made, is gone at teardown.
 */
export const test = base.extend<{
  readonly startDesktopEngine: (
    app: object,
    options?: DesktopEngineOptions
  ) => Promise<DesktopEngine>
}>({
  startDesktopEngine: async ({ serverRuntime }, use, testInfo) => {
    const cleanups: (() => Promise<void>)[] = []
    await use((app, options) =>
      bootDesktopEngine(app, options ?? {}, { testInfo, serverRuntime, cleanups })
    )
    for (const cleanup of cleanups.toReversed()) {
      await cleanup().catch((error: unknown) => {
        console.warn(`[e2e-fixture] desktop engine teardown: ${String(error)}`)
      })
    }
  },
})
