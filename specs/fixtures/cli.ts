/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { BINARY_PATH, checkBinaryFreshness } from '../../scripts/build/binary-build-stamp'
import { awaitCliServerReady, readListenerState } from './cli-server-readiness'
import { announceStartedDatabase } from './default-database'
import { childBaseEnv } from './inprocess-env'
import {
  clientHostForServerEnv,
  PINNED_LOOPBACK_BIND_ENV,
  shouldPinLoopbackBind,
  stopServer,
} from './server'
import { E2E_BINARY_VERIFIED_ENV, resolveServerCommand, sovriumArgv } from './spawn-sovrium'
import { TEST_ENCRYPTION_KEY, UPDATE_CHECK_OFF_ENV } from './test-constants'
import type { BinaryFreshness } from '../../scripts/build/binary-build-stamp'
import type { CliServerResult } from './types'
import type { ChildProcess } from 'node:child_process'

/**
 * Deterministic encryption key for E2E tests.
 *
 * Defined in `./test-constants` (a leaf module with no `@/...` imports) so
 * `playwright.config.ts` can import it without dragging path-alias resolution
 * into config loaders (knip, Playwright). Re-exported here for the specs that
 * spawn child CLIs without going through the helpers below
 * (e.g. `verbose-mode-logleveldebug.spec.ts`).
 */
export { TEST_ENCRYPTION_KEY }

/**
 * Overall budget for a CLI-spawned server to become ready: the same 20 s locally / 30 s
 * on CI as `waitForServerPort` in `./server`, whose comment explains why a larger
 * budget cannot mask a real failure (a server that cannot start EXITS, and that rejects
 * at once).
 */
const CLI_SERVER_READY_TIMEOUT_MS = process.env.CI ? 30_000 : 20_000

/**
 * Wait until a spawned `sovrium start` is genuinely serving — see
 * {@link awaitCliServerReady}: the last real `listening on` line, confirmed by an
 * `/api/health` that is not the degraded holding listener's 503 — and return its
 * port.
 *
 * On ANY failure the server is stopped (SIGTERM, then the whole process tree on
 * SIGKILL) BEFORE the error propagates. A boot that prints a port but never answers
 * would otherwise stay alive and hold its port for the rest of the run.
 */
async function waitUntilServing(
  serverProcess: ChildProcess,
  options: {
    readonly output: () => string
    readonly host: string
    readonly timeoutMs: number
    /** Appended to the failure headline, e.g. the cwd the server was started in. */
    readonly context?: string
  }
): Promise<number> {
  // A spawn failure (`ENOENT` on the binary) emits `error` and may never emit
  // `exit`, so it is raced in rather than left to the readiness budget. The
  // listener also keeps the `error` event from being unhandled.
  const spawnFailed = new Promise<never>((_, reject) => {
    serverProcess.once('error', (error) =>
      reject(new Error(`Failed to start CLI server: ${error.message}`))
    )
  })
  try {
    return await Promise.race([
      awaitCliServerReady({
        child: serverProcess,
        output: options.output,
        host: options.host,
        timeoutMs: options.timeoutMs,
      }),
      spawnFailed,
    ])
  } catch (error) {
    await stopServer(serverProcess)
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(options.context === undefined ? message : `[${options.context}] ${message}`, {
      cause: error,
    })
  }
}

/**
 * Helper to create a temporary config file with specified extension
 * @param content - The file content (JSON string, YAML string, etc.)
 * @param extension - The file extension (json, yaml, yml, etc.)
 * @returns The path to the created config file
 */
export async function createTempConfigFile(content: string, extension: string): Promise<string> {
  const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-cli-test-'))
  const configPath = join(tempDir, `config.${extension}`)
  await writeFile(configPath, content, 'utf-8')
  return configPath
}

/**
 * Helper to clean up a temporary config file and its directory
 * @param configPath - The path to the config file
 */
export async function cleanupTempConfigFile(configPath: string): Promise<void> {
  await rm(join(configPath, '..'), { recursive: true, force: true })
}

/**
 * A 1×1 transparent PNG (smallest valid PNG), used to verify the static-asset
 * route serves binary files byte-for-byte with the correct `image/png`
 * Content-Type. Bytes are the canonical minimal PNG produced by most encoders.
 */
const TINY_PNG_BYTES: Uint8Array = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

/**
 * The set of files written into a temporary public directory by
 * {@link createTempPublicDir}. Each value documents the realistic asset the
 * static-asset specs assert against.
 */
export interface TempPublicDirAssets {
  /** Absolute path to the created public directory (pass as `publicDir`). */
  readonly dir: string
  /** Raw bytes of `logo.png` (for byte-for-byte binary comparison). */
  readonly pngBytes: Uint8Array
}

/**
 * Create a temporary public-assets directory pre-populated with realistic
 * files for the "serve static assets" feature:
 *   - `index.html` — an HTML document (Content-Type `text/html`)
 *   - `style.css`  — a CSS stylesheet (Content-Type `text/css`)
 *   - `app.js`     — a JavaScript module (Content-Type `text/javascript`)
 *   - `logo.png`   — a binary 1×1 PNG (Content-Type `image/png`)
 *
 * @returns The directory path and the raw PNG bytes for assertions.
 */
export async function createTempPublicDir(): Promise<TempPublicDirAssets> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))

  await writeFile(
    join(dir, 'index.html'),
    '<!doctype html>\n<html lang="en"><head><title>Static Home</title></head>' +
      '<body><h1>Static asset index</h1></body></html>\n',
    'utf-8'
  )
  await writeFile(join(dir, 'style.css'), 'body { margin: 0; color: #111; }\n', 'utf-8')
  await writeFile(
    join(dir, 'app.js'),
    "export const ready = true\nconsole.log('static app bundle')\n",
    'utf-8'
  )
  await writeFile(join(dir, 'logo.png'), TINY_PNG_BYTES)

  return { dir, pngBytes: TINY_PNG_BYTES }
}

/**
 * Remove a temporary public directory created by {@link createTempPublicDir}.
 * @param dir - The directory path returned by `createTempPublicDir().dir`
 */
export async function cleanupTempPublicDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

/**
 * Create a throwaway data directory for a single spawned CLI server.
 *
 * `SOVRIUM_DATA_DIR` relocates the ENTIRE `.sovrium/` tree — the zero-config
 * SQLite database, local file storage, the compiled CSS, and the root-secret
 * file (see `src/domain/models/process-env/data-dir.ts`). Without it `parseDataDir()`
 * resolves `./.sovrium` against the CHILD's cwd, which is the repo root and
 * therefore byte-identical for every server spawned from this file.
 *
 * That is the *shared-state* half of the problem the per-instance lock dir already
 * solves. With `DATABASE_URL` unset, SQLite is the zero-config default
 * (`<dataDir>/database.db`), so parallel Playwright workers would run boot migrations
 * and the Better Auth account-identity pre-flight against ONE `database.db` and lose
 * the race as `SQLiteError: database is locked`.
 */
const createTempDataDir = (): Promise<string> => mkdtemp(join(tmpdir(), 'sovrium-data-'))

/**
 * Helper to start CLI with a config file and wait for server to be ready
 * @param configPath - Path to the config file (.json, .yaml, .yml)
 * @param options - Optional port, hostname, and database URL
 * @returns Server details and cleanup function
 */
export async function startCliWithConfigFile(
  configPath: string,
  options?: {
    port?: number
    hostname?: string
    databaseUrl?: string
    lockDir?: string
    /**
     * Base data directory for this server (`SOVRIUM_DATA_DIR`).
     *
     * Omit it and the fixture allocates a private temp dir per server, which is
     * what keeps parallel workers off each other's zero-config SQLite file.
     * Supply one only when two cooperating servers must genuinely SHARE state
     * (a restart-persistence assertion, say) — the fixture then treats the
     * directory as caller-owned and never removes it.
     */
    dataDir?: string
    /**
     * Directory of static assets to serve in server mode.
     * Passed as the `--publicDir <path>` CLI flag (the same flag `sovrium build`
     * already accepts). Drives the "serve static assets" feature in `sovrium start`.
     */
    publicDir?: string
    /**
     * Opt OUT of static-asset serving entirely. Translates to the
     * `--no-publicDir` flag, which disables the public-directory route even
     * when the conventional `./public` next to `app.yaml` exists. Mutually
     * exclusive with `publicDir` — passing both has no defined meaning here;
     * specs should pick one.
     */
    noPublicDir?: boolean
    /**
     * Extra environment variables merged into the spawned process env.
     * Wins over the fixture defaults so a spec can set `SOVRIUM_PUBLIC_DIR`,
     * `BASE_URL`, etc. (e.g. to test flag-wins-over-env precedence).
     */
    env?: Record<string, string>
  }
): Promise<CliServerResult> {
  // Append the --publicDir / --no-publicDir flag when one is supplied. The
  // flags are parsed in src/cli/runtime/dispatch.ts and threaded through to
  // setupPublicDirRoute (Hono GET /* catch-all).
  const cli = sovriumArgv([
    'start',
    configPath,
    ...(options?.publicDir ? ['--publicDir', options.publicDir] : []),
    ...(options?.noPublicDir ? ['--no-publicDir'] : []),
  ])

  // Isolate lock file per server instance to allow parallel test workers.
  // Priority: explicit option > env var (set by server-management tests) > auto-generated temp dir
  // The ambient values come from `childBaseEnv()`, never `process.env`: while an
  // in-process server is live its lock and data dirs sit on `process.env`, and
  // honouring them here made this child refuse as "Server already running".
  const baseEnv = childBaseEnv()
  const externalLockDir = options?.lockDir ?? baseEnv.SOVRIUM_LOCK_DIR
  const lockDir = externalLockDir ?? (await mkdtemp(join(tmpdir(), 'sovrium-lock-')))

  // Isolate the data dir per server instance for the same reason — see
  // {@link createTempDataDir}. Priority mirrors the lock dir exactly: explicit
  // option > caller-supplied env > ambient env > auto-generated temp dir. Note
  // that an ambient `SOVRIUM_DATA_DIR` is honoured as a deliberate escape hatch
  // and re-shares the tree across every server in that process; nothing in the
  // harness sets one.
  const externalDataDir =
    options?.dataDir ?? options?.env?.SOVRIUM_DATA_DIR ?? baseEnv.SOVRIUM_DATA_DIR
  const dataDir = externalDataDir ?? (await createTempDataDir())

  const env = {
    ...baseEnv,
    SOVRIUM_LOCK_DIR: lockDir,
    SOVRIUM_DATA_DIR: dataDir,
    SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    // Blanked unless the spec sets it: a runner started by systemd exports
    // `INVOCATION_ID` to everything under it, which makes a boot with no `PORT`
    // strict about a busy default port (`isStrictPortBoot`). A spec measuring
    // the development fallback would otherwise be measuring the runner.
    INVOCATION_ID: '',
    // Blanked, never inherited, unless the spec sets `port` or `env.PORT`. Bun
    // loads a worktree's `.env.local` into the harness, so `PORT` arrives here
    // as that worktree's preview port: a non-empty `PORT` is a strict boot, and
    // two parallel siblings then fight over one port. Deleting the key is not
    // enough — the child is `bun run` in the same cwd and re-reads `.env.local`
    // for any variable that is ABSENT, but leaves a present empty one alone.
    // Empty is the product's "unset" (`clean(PORT)`), so this keeps the
    // documented default: 3000, falling back to a free port when 3000 is busy.
    PORT: '',
    // The browser the document renderer finds when no `RENDERER_*` names one:
    // Playwright's own Chromium, as `buildChildEnv` gives every other CLI child.
    // Without it a server spawned here renders no PDF on a Linux runner, which
    // has no system Chrome (`renderer-chrome-detect.ts` looks only in the
    // system paths), while a Mac finds /Applications/Google Chrome.app and
    // passes: a template's `generatePdf` automation then fails "HTML rendering
    // is off" on CI alone. An ambient `BUN_CHROME_PATH` wins over it, and an
    // `env` entry wins over both.
    BUN_CHROME_PATH: baseEnv.BUN_CHROME_PATH ?? chromium.executablePath(),
    ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
      SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
    }),
  } as Record<string, string>

  if (options?.port !== undefined) {
    env.PORT = options.port.toString()
  }

  // The harness binds and addresses 127.0.0.1, never `localhost` — see
  // TEST_SERVER_BIND_HOST for the measured reason and the strict-posture
  // exception `shouldPinLoopbackBind` encodes. OPT-OUT: a spec whose subject is
  // the product-default bind (the banner's `→ http://localhost:PORT`) passes
  // `hostname: 'localhost'`, or `env: { SOVRIUM_BIND_HOST: '' }` for the truly
  // unset default; `url` then follows that bind. `HOSTNAME` is only ever blanked
  // here, never set: the server does not read it as the bind address.
  if (options?.hostname) {
    Object.assign(env, { SOVRIUM_BIND_HOST: options.hostname, HOSTNAME: '' })
  } else if (shouldPinLoopbackBind(options?.env ?? {})) {
    Object.assign(env, PINNED_LOOPBACK_BIND_ENV)
  }

  if (options?.databaseUrl) {
    env.DATABASE_URL = options.databaseUrl
  }

  // Merge caller-supplied env LAST so it wins over fixture defaults (lets a spec
  // exercise the SOVRIUM_PUBLIC_DIR env path, BASE_URL override, etc.).
  if (options?.env) {
    Object.assign(env, options.env)
  }

  const serverProcess = spawn(...cli, {
    env,
    stdio: 'pipe',
  })

  // Clean up auto-generated lock dir when server exits.
  // Don't clean up externally-provided lock dirs (managed by the test's beforeAll/afterAll).
  if (!externalLockDir) {
    serverProcess.once('exit', () => {
      rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })
  }

  // Same contract for the data dir: remove only what this fixture allocated.
  if (!externalDataDir) {
    serverProcess.once('exit', () => {
      rm(dataDir, { recursive: true, force: true }).catch(() => {})
    })
  }

  const outputBuffer: string[] = []
  serverProcess.stdout?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))
  serverProcess.stderr?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))

  const host = clientHostForServerEnv(env)
  const port = await waitUntilServing(serverProcess, {
    output: () => outputBuffer.join(''),
    host,
    timeoutMs: CLI_SERVER_READY_TIMEOUT_MS,
  })
  announceStartedDatabase(env.DATABASE_URL)

  return {
    process: serverProcess,
    url: `http://${host}:${String(port)}`,
    port,
    lockDir,
    dataDir,
    cleanup: async () => {
      await stopServer(serverProcess)
    },
  }
}

/**
 * Start `sovrium start` with **no positional config argument** from an explicit
 * working directory, and wait until it is accepting HTTP connections.
 *
 * This is the only fixture that exercises the no-argument invocation, which is
 * what config auto-discovery resolves. `startCliWithConfigFile` cannot stand in:
 * it always passes a path, so discovery is never reached, and it inherits the
 * harness cwd — a discovery assertion run from the repo root would be measuring
 * the repo root's contents rather than the test's own fixture files.
 *
 * Two environment variables are blanked by default. The child inherits
 * `childBaseEnv()` wholesale, so an `APP_SCHEMA` / `APP_SCHEMA_FILE` leaking in
 * from the harness or a developer shell would pre-empt discovery (it sits at a
 * higher priority) and turn every discovery assertion vacuous — the server
 * would boot, the test would pass, and it would prove nothing. The caller's
 * `env` is merged last, so a spec can deliberately set one back to assert the
 * priority ordering itself.
 *
 * @param cwd     Directory to run the CLI from — the directory discovery probes
 * @param options `env` overrides (merged last) and a startup timeout
 * @returns Server details, the captured startup output, and a cleanup function
 */
export async function startCliInDirectory(
  cwd: string,
  options?: { env?: Record<string, string>; timeoutMs?: number }
): Promise<CliServerResult & { output: string }> {
  // The child chdir's into `cwd`, which has no `src/`: the helper's source
  // command names the entry point absolutely, so it is still found.
  const cli = sovriumArgv(['start'])
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const timeoutMs = options?.timeoutMs ?? 20_000

  const env = {
    ...childBaseEnv(),
    SOVRIUM_LOCK_DIR: lockDir,
    SOVRIUM_DATA_DIR: join(cwd, '.sovrium'),
    SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    PORT: '0',
    APP_SCHEMA: '',
    APP_SCHEMA_FILE: '',
    ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
      SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
    }),
    ...options?.env,
  } as Record<string, string>

  const serverProcess = spawn(...cli, { cwd, env, stdio: 'pipe' })

  serverProcess.once('exit', () => {
    rm(lockDir, { recursive: true, force: true }).catch(() => {})
  })

  const outputBuffer: string[] = []
  serverProcess.stdout?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))
  serverProcess.stderr?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))

  const port = await waitUntilServing(serverProcess, {
    output: () => outputBuffer.join(''),
    host: 'localhost',
    timeoutMs,
    context: `cwd: ${cwd}`,
  })
  announceStartedDatabase(env.DATABASE_URL)

  return {
    process: serverProcess,
    url: `http://localhost:${String(port)}`,
    port,
    lockDir,
    dataDir: env.SOVRIUM_DATA_DIR as string,
    output: outputBuffer.join(''),
    cleanup: async () => {
      await stopServer(serverProcess)
    },
  }
}

/**
 * Spawn CLI server, wait for startup, execute requests, then capture
 * output that appeared AFTER the startup URL line.
 *
 * This enables testing runtime behavior (request logging, error output)
 * separately from startup output.
 *
 * @param configPath - Path to the config file
 * @param requestFn - Function to execute HTTP requests against the running server
 * @param options - Optional env overrides
 * @returns Startup output and runtime output as separate strings
 */
export async function captureRuntimeOutput(
  configPath: string,
  requestFn: (url: string) => Promise<void>,
  options?: { env?: Record<string, string> }
): Promise<{ startupOutput: string; runtimeOutput: string }> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  // Private `.sovrium/` tree per spawn — see {@link createTempDataDir}. This
  // helper boots a real server, so it runs boot migrations against the
  // zero-config SQLite database exactly like `startCliWithConfigFile`.
  const dataDir = await createTempDataDir()
  return new Promise<{ startupOutput: string; runtimeOutput: string }>((resolve, reject) => {
    const cli = sovriumArgv(['start', configPath])
    const child = spawn(...cli, {
      env: {
        ...childBaseEnv(),
        PORT: '0',
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        // Default to the eco-default AI provider (`ollama`, no API key, lazy
        // record-write evaluation) so configs that declare an AI-computed
        // field type still boot. `validateAiConfiguration` aborts startup
        // when AI fields/agents are present but `AI_PROVIDER` is unset —
        // several CLI specs (e.g. configs declaring an AI-computed field)
        // rely on the server *starting* so they can assert post-decode
        // behaviour. Overridable via `options.env` for specs that
        // intentionally test the unset path.
        //
        // `AI_BASE_URL` is also required: `checkBaseUrlPresence`
        // (APP-AI-CONFIG-018) aborts startup for an explicit
        // `AI_PROVIDER=ollama` with no endpoint. These AI-agnostic CLI
        // lifecycle tests are not exercising the Ollama config contract
        // (that lives in the Ollama config spec, which sets its own env),
        // so a placeholder local endpoint keeps the server booting.
        AI_PROVIDER: 'ollama',
        AI_BASE_URL: 'http://localhost:11434',
        ...options?.env,
      },
      stdio: 'pipe',
      cwd: process.cwd(),
    })

    const chunks: string[] = []
    let resolved = false

    child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
    child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

    child.on('error', (error) => {
      if (!resolved) {
        resolved = true
        reject(new Error(`Failed to start CLI: ${error.message}`))
      }
    })

    // Poll for server URL (indicates startup complete)
    const interval = setInterval(async () => {
      // The real server's announcement, never the degraded holding listener's —
      // see `readListenerState`. No probe request here: this helper measures
      // what the server prints for the caller's requests, and a fixture request
      // would land in that output.
      const port = readListenerState(chunks.join('')).servingPort
      if (port !== null && !resolved) {
        resolved = true
        clearInterval(interval)
        const serverUrl = `http://localhost:${port}`

        // Wait for any trailing startup output to flush
        await new Promise((r) => setTimeout(r, 200))
        const startupEndIndex = chunks.join('').length

        try {
          await requestFn(serverUrl)

          // Wait for log output to flush
          await new Promise((r) => setTimeout(r, 500))

          const fullOutput = chunks.join('')
          child.kill()

          resolve({
            startupOutput: fullOutput.slice(0, startupEndIndex),
            runtimeOutput: fullOutput.slice(startupEndIndex),
          })
        } catch (error) {
          child.kill()
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      }
    }, 100)

    // Timeout safety
    setTimeout(() => {
      if (!resolved) {
        resolved = true
        clearInterval(interval)
        child.kill()
        reject(new Error(`Server did not start within 15s. Output:\n${chunks.join('')}`))
      }
    }, 15_000)
  }).finally(() =>
    Promise.all([
      rm(lockDir, { recursive: true, force: true }).catch(() => {}),
      rm(dataDir, { recursive: true, force: true }).catch(() => {}),
    ])
  )
}

/**
 * Capture CLI command output (stdout + stderr) for error testing
 * @param configPath - Path to the config file to test
 * @param options - Optional settings for waitForServer, env, etc.
 * @returns Object with output, exitCode, and process
 */
export async function captureCliOutput(
  configPath: string,
  options?: {
    waitForServer?: boolean
    env?: Record<string, string>
    input?: string
  }
): Promise<{ output: string; exitCode: number | null }> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  // Private `.sovrium/` tree per spawn — see {@link createTempDataDir}. This
  // helper runs `sovrium start`, so it reaches boot migrations even on the
  // error paths it exists to capture.
  const dataDir = await createTempDataDir()
  return new Promise<{ output: string; exitCode: number | null }>((resolve, reject) => {
    const cli = sovriumArgv(['start', configPath])

    const childProcess = spawn(...cli, {
      env: {
        ...childBaseEnv(),
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        // Blanked unless the caller sets it, as in `startCliWithConfigFile`: a
        // runner started by systemd exports `INVOCATION_ID` to everything under
        // it, and a supervised boot with no `PORT` refuses a busy default port
        // instead of moving. Most callers here boot without a `PORT`, and
        // parallel workers share the default, so the runner would otherwise turn
        // an ordinary boot into a port race. Nothing here measures supervision.
        INVOCATION_ID: '',
        ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
          SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
        }),
        ...options?.env,
      },
      stdio: 'pipe',
    })

    const outputBuffer: string[] = []

    childProcess.stdout?.on('data', (data) => {
      outputBuffer.push(data.toString())
    })

    childProcess.stderr?.on('data', (data) => {
      outputBuffer.push(data.toString())
    })

    childProcess.on('error', (error) => {
      reject(new Error(`Failed to execute CLI: ${error.message}`))
    })

    childProcess.on('exit', (code) => {
      const output = outputBuffer.join('')
      // Always resolve (don't reject on non-zero exit codes)
      // This allows tests to check error handling scenarios
      resolve({ output, exitCode: code })
    })

    // Send input if provided
    if (options?.input && childProcess.stdin) {
      childProcess.stdin.write(options.input)
      childProcess.stdin.end()
    }

    // Timeout after 10 seconds (CLI should fail fast for error cases)
    setTimeout(() => {
      childProcess.kill()
      resolve({ output: outputBuffer.join(''), exitCode: null })
    }, 10_000)
  }).finally(() =>
    Promise.all([
      rm(lockDir, { recursive: true, force: true }).catch(() => {}),
      rm(dataDir, { recursive: true, force: true }).catch(() => {}),
    ])
  )
}

/**
 * The only variables a `clearEnv` child inherits from the harness.
 *
 * `PATH` so `bun` resolves at all, `HOME` and `TMPDIR` because the runtime wants a
 * cache and a scratch directory. Deliberately NOT `SOVRIUM_ENCRYPTION_KEY`: silently
 * injecting it is the exact failure `clearEnv` exists to prevent, since a spec would
 * then believe a variable absent that the harness had put back. A command that needs
 * the key passes it in `env`, where it is visible in the test body.
 */
const CLEAR_ENV_PASSTHROUGH = ['PATH', 'HOME', 'TMPDIR'] as const

/**
 * Build the child's environment.
 *
 * The default spreads `childBaseEnv()` (`process.env` minus any live in-process
 * server's overlay, see `./inprocess-env`), so an `env` entry ADDS a variable and can never
 * remove one. That is fine for a spec asserting what a command DOES with a variable,
 * and useless for one asserting what it does WITHOUT: passing `{ DATABASE_URL }` does
 * not unset `AUTH_SECRET`, so a developer with it exported in their shell turns such a
 * spec green while the property it claims to pin goes untested.
 *
 * The default also names Playwright's own installed Chromium as `BUN_CHROME_PATH`,
 * the browser a CLI command lays pages out in off macOS (the design-system export
 * measures each drawn page, `src/infrastructure/browser/page-measure-live.ts`).
 * The suite already downloads it, and a Linux runner has no system Chrome, so
 * without it the export falls back to an estimate. An ambient `BUN_CHROME_PATH`
 * wins over it, and an `env` entry wins over both. `RENDERER_NO_SANDBOX` needs no
 * entry here: it arrives with `childBaseEnv()` like every other ambient variable.
 *
 * The default also turns the engine's release check off (`UPDATE_CHECK_OFF_ENV`,
 * ADR-036 A5), so a `sovrium start` child never runs the background check
 * unless its spec sets `SOVRIUM_UPDATE_CHECK` back on in `env`.
 *
 * `clearEnv: true` inverts that. The child sees {@link CLEAR_ENV_PASSTHROUGH} and
 * exactly what the caller passed — nothing else — so an absence is provable rather
 * than ambient.
 */
const buildChildEnv = (
  clearEnv: boolean | undefined,
  overrides: Record<string, string> | undefined
): NodeJS.ProcessEnv =>
  clearEnv === true
    ? {
        ...Object.fromEntries(
          CLEAR_ENV_PASSTHROUGH.map((key) => [key, childBaseEnv()[key]]).filter(
            ([, value]) => value !== undefined
          )
        ),
        ...overrides,
      }
    : {
        ...childBaseEnv(),
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        BUN_CHROME_PATH: childBaseEnv().BUN_CHROME_PATH ?? chromium.executablePath(),
        ...UPDATE_CHECK_OFF_ENV,
        ...overrides,
      }

/**
 * Capture output from any CLI subcommand (non-server commands like schema, validate)
 * @param subcommand - The CLI subcommand to run (e.g., 'schema', 'validate')
 * @param args - Additional arguments to pass after the subcommand
 * @param options - Optional env overrides, timeout (default: 30s), cwd, and
 *                  `clearEnv` to run with a scrubbed environment instead of an
 *                  inherited one (see {@link buildChildEnv})
 * @returns Object with stdout, stderr, and exitCode
 */
export async function captureCliCommand(
  subcommand: string,
  args: readonly string[] = [],
  options?: {
    env?: Record<string, string>
    timeout?: number
    cwd?: string
    clearEnv?: boolean
  }
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const timeoutMs = options?.timeout ?? 30_000
  return new Promise((resolve, reject) => {
    // Detect execution mode:
    // 1. Absolute path (binary): spawn the binary directly
    // 2. 'run' subcommand: bun run <args> (package.json scripts)
    // 3. Otherwise: the Sovrium CLI for this test (`./spawn-sovrium` — source
    //    by absolute entry point, so a caller's `cwd` cannot hide it, or the
    //    compiled binary), then <subcommand> <args>
    const isAbsolutePath = subcommand.startsWith('/')
    const isBunRun = subcommand === 'run'

    const [command, spawnArgs] = isAbsolutePath
      ? [subcommand, [...args]]
      : isBunRun
        ? ['bun', ['run', ...args]]
        : sovriumArgv([subcommand, ...args])

    const childProcess = spawn(command, spawnArgs, {
      env: buildChildEnv(options?.clearEnv, options?.env),
      stdio: 'pipe',
      // Honor an optional cwd override so commands that branch on
      // `process.cwd()` (e.g. `sovrium init` with no positional arg, `sovrium
      // types`) can be tested against an isolated workspace without polluting
      // the worktree.
      //
      // This applies to the BINARY branch too. `sovrium types` writes into the current
      // directory by definition, and `sovrium validate app.ts` resolves a relative path
      // against it, so dropping the caller's `cwd` would point the binary at the REPO
      // ROOT, where the command would write `sovrium.d.ts` next to the checkout's own
      // `tsconfig.json`.
      //
      // Safe for the source branch as before: `./spawn-sovrium` names the entry
      // point absolutely, so `bun run` still finds the CLI after chdir.
      ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
    })

    const stdoutBuffer: string[] = []
    const stderrBuffer: string[] = []

    // Decode as a UTF-8 STREAM: a pipe chunk may end inside a multi-byte
    // character, and `chunk.toString()` per chunk turns each half into U+FFFD.
    // Long outputs (`sovrium docs --full`) cross such a boundary by chance.
    childProcess.stdout?.setEncoding('utf8')
    childProcess.stderr?.setEncoding('utf8')

    childProcess.stdout?.on('data', (data) => {
      stdoutBuffer.push(data.toString())
    })

    childProcess.stderr?.on('data', (data) => {
      stderrBuffer.push(data.toString())
    })

    // Guard against the kill-timer firing after the process has already
    // exited normally (which would otherwise leave a stray timer alive and
    // attempt a second `resolve`).
    // This path resolves BEFORE the `exit` handler runs, so the exit
    // handler's signal-note never surfaces for harness kills — stamp the
    // cause here or `exitCode: null` stays undiagnosable in CI logs.
    const killTimer = setTimeout(() => {
      childProcess.kill()
      resolve({
        stdout: stdoutBuffer.join(''),
        stderr:
          stderrBuffer.join('') +
          `\n[harness] child killed after ${timeoutMs}ms captureCliCommand timeout (exitCode null = harness watchdog, not a CLI exit)\n`,
        exitCode: null,
      })
    }, timeoutMs)

    childProcess.on('error', (error) => {
      clearTimeout(killTimer)
      reject(new Error(`Failed to execute CLI: ${error.message}`))
    })

    childProcess.on('exit', (code, signal) => {
      clearTimeout(killTimer)
      // `exitCode: null` is ambiguous on its own — it means either "our kill timer
      // fired" or "something else killed the child" (OOM under parallel load, a runner
      // reaping). Callers assert on stdout/stderr, so append the signal there: without
      // it an external kill reads as a plain CLI failure.
      const killNote =
        signal !== null
          ? `\n[harness] child killed by signal ${signal} (not a CLI exit — terminated externally)\n`
          : ''
      resolve({
        stdout: stdoutBuffer.join(''),
        stderr: stderrBuffer.join('') + killNote,
        exitCode: code,
      })
    })
  })
}

/**
 * Run a CLI verb into a reader that closes the pipe early, exactly as
 * `sovrium licenses | head -c 64` does: `head` takes its bytes and exits while
 * the verb is still writing, so a verb whose output exceeds the pipe buffer is
 * guaranteed to meet `EPIPE` on its next write.
 *
 * The pipe is a real shell pipe on purpose. Closing a child's stdout from the
 * test process is not equivalent: under Bun the parent keeps draining into its
 * own buffer, the verb never sees a closed reader, and the step passes against
 * the very bug it guards.
 *
 * @returns The verb's stderr, the VERB's exit code (`PIPESTATUS[0]`, not
 *   `head`'s), and the bytes `head` read (proof the verb had started printing).
 */
export async function captureCliClosingStdoutEarly(
  subcommand: string,
  args: readonly string[] = [],
  options?: { cwd?: string; timeout?: number }
): Promise<{ stderr: string; exitCode: number | null; received: number }> {
  const timeoutMs = options?.timeout ?? 60_000
  const script = '"$@" | head -c 64; exit "${PIPESTATUS[0]}"'
  return new Promise((resolve, reject) => {
    const child = spawn(
      'bash',
      ['-c', script, 'bash', ...resolveServerCommand(), subcommand, ...args],
      {
        env: buildChildEnv(undefined, undefined),
        stdio: 'pipe',
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
      }
    )
    const stderr: string[] = []
    let received = 0
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (data: string) => stderr.push(data))
    child.stdout?.on('data', (chunk: Buffer) => {
      received += chunk.length
    })
    const killTimer = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(killTimer)
      reject(new Error(`Failed to execute CLI: ${error.message}`))
    })
    child.on('exit', (code) => {
      clearTimeout(killTimer)
      resolve({ stderr: stderr.join(''), exitCode: code, received })
    })
  })
}

/**
 * Spawn the CLI in production mode and resolve once the server is listening.
 *
 * The setup every production-mode spec needs:
 *   - `NODE_ENV=production` + a valid `SOVRIUM_ENCRYPTION_KEY` (required by
 *     `src/infrastructure/crypto/token-encrypt.ts` at module load).
 *   - `AUTH_SECRET` of sufficient length for Better Auth.
 *   - An isolated `SOVRIUM_LOCK_DIR` per spawn (parallel-safe).
 *   - `PORT=0` so Bun picks an open port.
 *   - URL detection from the startup banner.
 *
 * Use the `cssFile` shorthand to point at a pre-compiled CSS file, or pass
 * arbitrary overrides via `env`. `env` wins over the defaults so individual
 * tests can override `NODE_ENV`, `AUTH_SECRET`, etc. when needed.
 *
 * The caller tears the server down with the returned `cleanup()`, which kills the
 * process and removes its lock and data directories.
 */
export async function spawnProductionCli(
  configPath: string,
  options?: {
    env?: Record<string, string>
    cssFile?: string
    timeoutMs?: number
  }
): Promise<SpawnProductionCliResult> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  // Private `.sovrium/` tree per spawn — see {@link createTempDataDir}.
  const dataDir = await createTempDataDir()
  const timeoutMs = options?.timeoutMs ?? 15_000
  const cleanupTempDirs = () =>
    Promise.all([
      rm(lockDir, { recursive: true, force: true }).catch(() => {}),
      rm(dataDir, { recursive: true, force: true }).catch(() => {}),
    ])

  return new Promise<SpawnProductionCliResult>((resolve, reject) => {
    const cli = sovriumArgv(['start', configPath])
    const proc = spawn(...cli, {
      env: {
        ...childBaseEnv(),
        NODE_ENV: 'production',
        PORT: '0',
        AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        SOVRIUM_LOCK_DIR: lockDir,
        // Without it every production spawn would boot against the repository-root
        // `.sovrium/`.
        SOVRIUM_DATA_DIR: dataDir,
        ...(options?.cssFile && { SOVRIUM_CSS_FILE: options.cssFile }),
        ...options?.env,
      },
      stdio: 'pipe',
    })

    const buf: string[] = []
    let resolved = false

    const handleOutput = (data: Buffer) => {
      buf.push(data.toString())
      // The real server's announcement, never the degraded holding listener's.
      const port = readListenerState(buf.join('')).servingPort
      if (port !== null && !resolved) {
        resolved = true
        const url = `http://localhost:${port}`
        resolve({
          url,
          serverProcess: proc,
          cleanup: async () => {
            proc.kill()
            await cleanupTempDirs()
          },
        })
      }
    }

    proc.stdout?.on('data', handleOutput)
    proc.stderr?.on('data', handleOutput)

    proc.on('error', (err) => {
      if (!resolved) {
        resolved = true
        cleanupTempDirs()
        reject(err)
      }
    })

    proc.on('exit', (code) => {
      if (!resolved) {
        resolved = true
        cleanupTempDirs()
        reject(
          new Error(
            `Production CLI exited with code ${code} before startup. Output: ${buf.join('')}`
          )
        )
      }
    })

    setTimeout(() => {
      if (!resolved) {
        resolved = true
        proc.kill()
        cleanupTempDirs()
        reject(new Error(`Server did not start within ${timeoutMs}ms. Output: ${buf.join('')}`))
      }
    }, timeoutMs)
  })
}

/**
 * Result type for {@link spawnProductionCli}.
 *
 * `cleanup()` kills the process and removes the directories the spawn made.
 */
export interface SpawnProductionCliResult {
  readonly url: string
  readonly serverProcess: ChildProcess
  readonly cleanup: () => Promise<void>
}

/**
 * Check if a compiled binary can execute on this platform.
 * On macOS 26.x, unsigned Mach-O binaries are killed by the kernel (SIGKILL, exit 137).
 * Returns true if the binary runs successfully, false otherwise.
 */
export async function canBinaryExecute(binaryPath: string): Promise<boolean> {
  const { exitCode } = await captureCliCommand(binaryPath, ['--version'], { timeout: 5000 })
  return exitCode === 0
}

/**
 * Gate a binary packaging spec on the compiled binary being present AND
 * executable on this host.
 *
 * The binary is GUARANTEED to be built before the @packaging tier runs (CI
 * builds it inline; locally `bun run build:binary`), so its ABSENCE is a hard
 * failure rather than a silent skip — a missing binary means the build step
 * regressed and must be surfaced, not swallowed.
 *
 * The one legitimate no-op is a host that produces a binary it cannot execute:
 * on macOS 26.x the kernel SIGKILLs unsigned Mach-O binaries (exit 137). That
 * is a platform capability gate, not a packaging defect, so the caller skips.
 *
 * @returns `true` when the binary runs (proceed); `false` when it is present
 *          but cannot execute on this host (caller should `test.skip()`).
 *          Throws when the binary file is absent.
 */
export async function requireExecutableBinary(binaryPath: string): Promise<boolean> {
  const exists = await stat(binaryPath)
    .then(() => true)
    .catch(() => false)
  if (!exists) {
    throw new Error(
      `Compiled binary not found at ${binaryPath}. The @packaging tier requires ` +
        `\`bun run build:binary\` to have produced it before these specs run.`
    )
  }
  return canBinaryExecute(binaryPath)
}

/** The freshness of `./sovrium`, hashed at most once per worker; see {@link compiledBinaryFreshness}. */
let binaryFreshnessInThisProcess: BinaryFreshness | undefined

/**
 * Whether `./sovrium` was compiled from this tree at HEAD (`checkBinaryFreshness`,
 * the check the server harness runs before it spawns the binary).
 *
 * A step that compares what the binary writes with what source writes needs it:
 * the binary stamps its build commit on what it writes, so a binary built at
 * another commit differs from source by that stamp alone and the comparison fails
 * on bytes that say nothing about the change under test. Skip such a step, or fail
 * it with {@link STALE_BINARY_HINT}, when `current` is false.
 *
 * Hashing the build inputs takes seconds, so the verdict is kept for the worker;
 * a binary `specs/global-setup.ts` already verified is current without a rehash.
 */
export function compiledBinaryFreshness(): BinaryFreshness {
  if (process.env[E2E_BINARY_VERIFIED_ENV] === BINARY_PATH) {
    return { current: true, reason: 'verified by the global setup of this run' }
  }
  binaryFreshnessInThisProcess ??= checkBinaryFreshness()
  return binaryFreshnessInThisProcess
}

/** What a step that needs a current binary says when it is not. */
export const STALE_BINARY_HINT =
  'the compiled ./sovrium is not built from this tree at HEAD: rebuild it with `bun run build:binary`'

// ---------------------------------------------------------------------------
// Binary packaging tier — clean-working-directory spawn harness
// ---------------------------------------------------------------------------

/**
 * Options for {@link spawnBinaryInTempDir}.
 *
 * @property env            Extra environment variables (win over the defaults).
 * @property files          Files written into the fresh temp cwd before spawn,
 *                          keyed by basename → content (e.g. `{ 'app.yaml': '…' }`).
 * @property waitForServer  When true, resolve once the startup URL is printed
 *                          (server mode); otherwise resolve on process exit
 *                          (one-shot command mode).
 * @property timeoutMs      Hard timeout (default 30_000).
 * @property cwd            Reuse an existing working directory instead of
 *                          minting a fresh `mkdtemp` dir. Used by the lock-file
 *                          collision test, which must launch a SECOND instance
 *                          in the SAME dir as the first.
 * @property lockDir        Reuse an existing lock dir (pairs with `cwd` for the
 *                          lock-collision scenario). Defaults to a fresh dir.
 * @property cleanupDirs    When false, `cleanup()` kills the process but does
 *                          NOT remove `cwd`/`lockDir` — the caller owns their
 *                          lifecycle (set automatically when `cwd`/`lockDir`
 *                          are reused so the first instance's dirs survive).
 */
export interface SpawnBinaryOptions {
  readonly env?: Record<string, string>
  readonly files?: Readonly<Record<string, string>>
  readonly waitForServer?: boolean
  readonly timeoutMs?: number
  readonly cwd?: string
  readonly lockDir?: string
  readonly cleanupDirs?: boolean
}

/**
 * Result of {@link spawnBinaryInTempDir}.
 *
 * @property output    Combined stdout + stderr captured so far.
 * @property exitCode  Process exit code, or null when killed / still running
 *                     (server mode resolves with null while the process lives).
 * @property url       Advertised startup URL — present when `waitForServer`.
 * @property cwd        The working directory the binary ran in (fresh temp dir
 *                     unless `cwd` was supplied). Expose so a follow-up call can
 *                     reuse it (lock-collision test).
 * @property lockDir   The isolated lock directory the binary used.
 * @property cleanup   Terminate the process and, unless dir-reuse is in effect,
 *                     remove the temp working + lock directories.
 */
export interface SpawnBinaryResult {
  readonly output: string
  readonly exitCode: number | null
  readonly url?: string
  readonly cwd: string
  readonly lockDir: string
  readonly cleanup: () => Promise<void>
}

/**
 * Spawn the compiled `sovrium` binary inside a fresh, isolated working
 * directory and (optionally) wait for its HTTP server to advertise a URL.
 *
 * This is the core harness for the binary packaging tier (ADR-015). Its whole
 * point is the clean-working-directory invariant: the binary is launched with
 *
 *   - `cwd`  = a fresh `mkdtemp` dir, so `./database.db` + any lock files land
 *              in the temp dir and NEVER pollute the repo root, and
 *   - `SOVRIUM_LOCK_DIR` = an isolated lock dir (parallel-safe), and
 *   - `PORT=0` so Bun picks a free port.
 *
 * Because the cwd has no repo `dist/`/`src/`/`specs/`, any asset the binary serves must
 * come from its EMBEDDED payload — proving the `isCompiled` path, not a disk fallback
 * that would be absent where the binary is installed.
 *
 * Pass `cwd` (and usually `lockDir`) to reuse the directories of a prior spawn
 * — the lock-collision scenario launches a second instance in the SAME dir; in
 * that case the dirs are NOT removed on `cleanup()` (the first call owns them).
 *
 * @param binaryPath  Absolute path to the compiled binary.
 * @param args        CLI arguments (e.g. `['start', '/abs/app.yaml']`).
 * @param opts        See {@link SpawnBinaryOptions}.
 */
export async function spawnBinaryInTempDir(
  binaryPath: string,
  args: readonly string[],
  opts?: SpawnBinaryOptions
): Promise<SpawnBinaryResult> {
  const reuseDirs = opts?.cwd !== undefined || opts?.lockDir !== undefined
  const cwd = opts?.cwd ?? (await mkdtemp(join(tmpdir(), 'sovrium-packaging-')))
  const lockDir = opts?.lockDir ?? (await mkdtemp(join(tmpdir(), 'sovrium-packaging-lock-')))
  const timeoutMs = opts?.timeoutMs ?? 30_000
  // Default: clean up the dirs we minted; never clean up reused dirs.
  const cleanupDirs = opts?.cleanupDirs ?? !reuseDirs

  for (const [name, content] of Object.entries(opts?.files ?? {})) {
    await writeFile(join(cwd, name), content, 'utf-8')
  }

  const child: ChildProcess = spawn(binaryPath, [...args], {
    cwd,
    env: {
      ...childBaseEnv(),
      PORT: '0',
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      ...opts?.env,
    },
    stdio: 'pipe',
  })

  const buffer: string[] = []
  const cleanup = async (): Promise<void> => {
    child.kill('SIGTERM')
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 4000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    if (cleanupDirs) {
      await rm(cwd, { recursive: true, force: true })
      await rm(lockDir, { recursive: true, force: true })
    }
  }

  return new Promise<SpawnBinaryResult>((resolve, reject) => {
    let settled = false

    const onData = (data: Buffer): void => {
      buffer.push(data.toString())
      if (opts?.waitForServer && !settled) {
        // The real server's announcement, never the degraded holding listener's.
        const port = readListenerState(buffer.join('')).servingPort
        if (port !== null) {
          settled = true
          resolve({
            output: buffer.join(''),
            exitCode: null,
            url: `http://localhost:${String(port)}`,
            cwd,
            lockDir,
            cleanup,
          })
        }
      }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)

    child.on('error', (error) => {
      if (!settled) {
        settled = true
        cleanup().finally(() => reject(new Error(`Failed to spawn binary: ${error.message}`)))
      }
    })

    child.on('exit', (code) => {
      if (!settled) {
        settled = true
        resolve({ output: buffer.join(''), exitCode: code, cwd, lockDir, cleanup })
      }
    })

    setTimeout(() => {
      if (!settled) {
        settled = true
        child.kill('SIGKILL')
        if (opts?.waitForServer) {
          cleanup().finally(() =>
            reject(
              new Error(
                `Binary server did not start within ${timeoutMs}ms. Output: ${buffer.join('')}`
              )
            )
          )
        } else {
          resolve({ output: buffer.join(''), exitCode: null, cwd, lockDir, cleanup })
        }
      }
    }, timeoutMs)
  })
}

// ---------------------------------------------------------------------------
// Binary packaging tier — isolated (clean-checkout) build harness
// ---------------------------------------------------------------------------

/**
 * Result of {@link buildBinaryIsolated}.
 *
 * @property exitCode   The `bun run build:binary` exit code (0 on success).
 * @property output     Combined stdout + stderr from the build.
 * @property binaryPath Absolute path to the produced binary INSIDE the throwaway
 *                      worktree (valid only until {@link cleanup} runs).
 * @property binarySize Size in bytes of the produced binary, or 0 if absent.
 * @property cleanup    Remove the throwaway git worktree (always call, even on
 *                      failure — it is a no-op-safe `git worktree remove --force`).
 */
export interface IsolatedBuildResult {
  readonly exitCode: number | null
  readonly output: string
  readonly binaryPath: string
  readonly binarySize: number
  readonly cleanup: () => Promise<void>
}

/**
 * The whole budget of {@link buildBinaryIsolated}: checkout and build together.
 *
 * The build takes two to three minutes on a loaded machine, and the release suite runs
 * it beside its other workers, so the budget leaves room for the host to pause during
 * it. It only bounds a build that will never end. A caller's own test limit must be
 * larger, with room for `cleanup()` (up to 40 s under load).
 */
export const ISOLATED_BUILD_TIMEOUT_MS = 480_000

/**
 * Run `bun run build:binary` in a throwaway git worktree so the asset
 * generators NEVER mutate the repo's committed `src/`.
 *
 * Why this exists (the clean-`src/` invariant):
 *   `bun run build:binary` runs the embedded-asset generators (generate-css-assets,
 *   generate-embedded-{static,runtime}-assets), which `writeFileSync` into committed
 *   `src/` paths. Running it from the repo root regenerates those files in place and
 *   dirties the working tree, producing committable code from a test run. The
 *   generators are deterministic, so the diff only appears when the committed assets
 *   are STALE — but a test must never leave the tree dirty regardless. (Staleness
 *   itself is caught separately by the generated-assets drift guard in `bun run
 *   quality`.)
 *
 * Mechanism:
 *   1. `git worktree add --detach <tmp> HEAD` — a clean checkout of the current
 *      commit (git hardlinks unchanged blobs, so this is fast).
 *   2. Symlink the repo's `node_modules` into the worktree so `bun` resolves
 *      deps without a slow `bun install`. The build only READS node_modules.
 *      The runtime-manifest generator refuses a symlinked `node_modules` (its
 *      chunk names differ from a real install's), so the build declares itself
 *      throwaway for THIS worktree via `SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT`
 *      (`scripts/lib/throwaway-runtime-manifest.ts`), on this child only; every
 *      other build path scrubs it. That is honest here: the manifest is
 *      consistent with the `dist/` built beside it, and step 5 deletes both.
 *   3. Run `bun run build:binary` INSIDE the worktree — every generator scans
 *      and writes the worktree's own `src/`/`examples`, never the repo's.
 *   4. Stat the produced binary (the worktree's `./sovrium`) for the assertion.
 *   5. `cleanup()` removes the worktree. Because it is `--detach`ed and
 *      untracked changes are the regenerated assets, `--force` discards them.
 *
 * This also makes the test a faithful "`build:binary` works from a clean
 * checkout" — the strongest form of the original assertion.
 *
 * @param options.timeoutMs  Budget shared by the checkout and the build, after
 *                           which the running child is killed (default
 *                           {@link ISOLATED_BUILD_TIMEOUT_MS}).
 */
export async function buildBinaryIsolated(options?: {
  timeoutMs?: number
}): Promise<IsolatedBuildResult> {
  const repoRoot = process.cwd()
  const nodeModules = join(repoRoot, 'node_modules')
  // Unique worktree path: PID + random suffix avoids collisions with the other
  // worktrees that may exist on this machine.
  const worktreeBase = await mkdtemp(join(tmpdir(), 'sovrium-isobuild-'))
  const worktreeDir = join(worktreeBase, 'wt')
  const timeoutMs = options?.timeoutMs ?? ISOLATED_BUILD_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs

  const cleanup = async (): Promise<void> => {
    // `git worktree remove --force` discards the regenerated (untracked) assets
    // and unregisters the worktree; then drop the temp parent dir. Both are
    // best-effort so cleanup never throws and never blocks the spec teardown.
    await new Promise<void>((resolve) => {
      const remove = spawn('git', ['worktree', 'remove', '--force', worktreeDir], {
        cwd: repoRoot,
        stdio: 'ignore',
      })
      remove.on('exit', () => resolve())
      remove.on('error', () => resolve())
    })
    await rm(worktreeBase, { recursive: true, force: true }).catch(() => {})
    // Prune any dangling administrative entry if the dir was already gone.
    await new Promise<void>((resolve) => {
      const prune = spawn('git', ['worktree', 'prune'], { cwd: repoRoot, stdio: 'ignore' })
      prune.on('exit', () => resolve())
      prune.on('error', () => resolve())
    })
  }

  // Helper: run a child to completion, capturing combined output.
  const runToCompletion = (
    command: string,
    args: readonly string[],
    cwd: string,
    extraEnv: Readonly<Record<string, string>> = {}
  ): Promise<{ exitCode: number | null; output: string }> =>
    new Promise((resolve, reject) => {
      const child = spawn(command, [...args], {
        cwd,
        env: { ...childBaseEnv(), SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY, ...extraEnv },
        stdio: 'pipe',
      })
      const buf: string[] = []
      child.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
      child.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
      const timer = setTimeout(
        () => {
          child.kill('SIGKILL')
          resolve({ exitCode: null, output: `${buf.join('')}\n[timed out after ${timeoutMs}ms]` })
        },
        Math.max(0, deadline - Date.now())
      )
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        resolve({ exitCode: code, output: buf.join('') })
      })
    })

  try {
    // 1. Clean checkout of HEAD in a throwaway worktree.
    const add = await runToCompletion(
      'git',
      ['worktree', 'add', '--detach', worktreeDir, 'HEAD'],
      repoRoot
    )
    if (add.exitCode !== 0) {
      const result: IsolatedBuildResult = {
        exitCode: add.exitCode,
        output: `git worktree add failed:\n${add.output}`,
        binaryPath: join(worktreeDir, 'sovrium'),
        binarySize: 0,
        cleanup,
      }
      return result
    }

    // 2. Make deps resolvable without a fresh install.
    await symlink(nodeModules, join(worktreeDir, 'node_modules'))

    // 3. Build INSIDE the worktree — generators write the worktree's src/, not ours.
    const build = await runToCompletion('bun', ['run', 'build:binary'], worktreeDir, {
      SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT: worktreeDir,
    })

    // 4. Measure the produced binary.
    const binaryPath = join(worktreeDir, 'sovrium')
    const binarySize = await stat(binaryPath)
      .then((s) => s.size)
      .catch(() => 0)

    return { exitCode: build.exitCode, output: build.output, binaryPath, binarySize, cleanup }
  } catch (error) {
    await cleanup()
    throw error instanceof Error ? error : new Error(String(error))
  }
}

// ---------------------------------------------------------------------------
// `sovrium mcp` — stdio JSON-RPC sessions
// ---------------------------------------------------------------------------

/**
 * What one `sovrium mcp` stdio session produced.
 *
 * `messages` and `unparsedStdoutLines` partition stdout, and keeping them apart
 * is the point rather than a convenience: the MCP stdio binding says the server
 * *"MUST NOT write anything to its stdout that is not a valid MCP message"*, so
 * a non-empty `unparsedStdoutLines` IS the violation. Parsing leniently and
 * dropping what fails — which is what the reference SDK's `ReadBuffer` does, by
 * design, to survive hot-reload tooling — would make that violation invisible to
 * the very specs written to catch it.
 */
export interface McpStdioSessionResult {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
  /** Every stdout line that parsed as a JSON object, in order. */
  readonly messages: ReadonlyArray<Record<string, unknown>>
  /** Every non-empty stdout line that did NOT. Must be empty. */
  readonly unparsedStdoutLines: ReadonlyArray<string>
}

export interface McpStdioSessionOptions {
  /**
   * Absolute path to a compiled binary. Omitted, the session runs the CLI the
   * test resolves through `./spawn-sovrium` (source, or `SOVRIUM_E2E_BINARY`),
   * mirroring `captureCliCommand`'s modes so one harness serves both the CLI
   * tier and `@packaging`.
   */
  readonly command?: string
  /** Arguments appended after the `mcp` verb (e.g. `['--project', dir]`). */
  readonly args?: readonly string[]
  /** Messages written to stdin, one per line, in order. stdin is closed after. */
  readonly send: ReadonlyArray<Record<string, unknown>>
  readonly cwd?: string
  readonly env?: Record<string, string>
  readonly clearEnv?: boolean
  readonly timeout?: number
}

/**
 * Drive `sovrium mcp` over a real pipe and read back what it wrote.
 *
 * Deliberately NOT `captureCliCommand`: that helper has no stdin, and an MCP stdio
 * server is defined entirely by what it does with one. Nor `mcpClient.connect('stdio')`
 * — that fixture throws on stdio and says why, because an HTTP client helper cannot
 * express a process lifecycle.
 *
 * stdin is closed once every message is written, which is also the EOF the verb
 * exits on, so a session that hangs fails on the timeout rather than wedging a
 * worker.
 */
export async function runMcpStdioSession(
  options: McpStdioSessionOptions
): Promise<McpStdioSessionResult> {
  const timeoutMs = options.timeout ?? 30_000
  const cmd = [
    ...(options.command !== undefined ? [options.command] : resolveServerCommand()),
    'mcp',
    ...(options.args ?? []),
  ]

  const child = Bun.spawn(cmd, {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: buildChildEnv(options.clearEnv, options.env) as Record<string, string>,
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
  })

  for (const message of options.send) {
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }
  await child.stdin.end()

  const killTimer = setTimeout(() => {
    child.kill()
  }, timeoutMs)

  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  const exitCode = await child.exited
  clearTimeout(killTimer)

  const lines = stdout.split('\n').filter((line) => line.trim().length > 0)
  const parsed = lines.map((line) => {
    try {
      const value: unknown = JSON.parse(line)
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { ok: true as const, message: value as Record<string, unknown> }
        : { ok: false as const, line }
    } catch {
      return { ok: false as const, line }
    }
  })

  return {
    stdout,
    stderr,
    exitCode,
    messages: parsed.flatMap((entry) => (entry.ok ? [entry.message] : [])),
    unparsedStdoutLines: parsed.flatMap((entry) => (entry.ok ? [] : [entry.line])),
  }
}

/** The JSON-RPC response carrying `id`, or `undefined` when the server sent none. */
export function findJsonRpcResponse(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> | undefined {
  return messages.find((message) => message.id === id)
}

/**
 * A legacy-era `initialize` request — what Claude Desktop and a
 * default-configured Claude Code actually send to a stdio server.
 *
 * `protocolVersion` defaults to `2025-11-25`, the last legacy revision and the
 * SDK's `LATEST_PROTOCOL_VERSION`.
 */
export function legacyInitializeRequest(
  id: number,
  protocolVersion = '2025-11-25'
): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'sovrium-e2e-stdio-client', version: '0.0.0' },
    },
  }
}

// Re-export types from types.ts for convenience
export type { CliServerResult } from './types'
