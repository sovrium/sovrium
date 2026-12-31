/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable max-params */
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { killBunServersInThisWorktree } from '../../scripts/lib/worktree-scoped-kill'
import { AiTestHelper } from './ai'
import { DatabaseTemplateManager, generateTestDatabaseName } from './database'
import { announceStartedDatabase } from './default-database'
import { MailpitHelper } from './email'
import { childBaseEnv } from './inprocess-env'
import { storageSettingsOf } from './install-env'
import { refuseSharedLocalhostPort } from './localhost-address'
import { referenceExecArgv } from './reference-machine'
import {
  exitedBeforeStart,
  HEALTH_CHECK_FAILED,
  isTransientStartupFailure,
  PORT_WAIT_TIMEOUT,
  SPAWN_FAILED,
} from './server-startup-signatures'
import { sovriumArgv } from './spawn-sovrium'
import { StorageTestHelper } from './storage'
import {
  TEST_ENCRYPTION_KEY,
  TEST_INTERNAL_SCHEDULER_TOKEN,
  UPDATE_CHECK_OFF_ENV,
} from './test-constants'
import type { ServerRuntime } from './spawn-sovrium'
import type { ChildProcess } from 'node:child_process'

/**
 * The host every harness-booted test server binds, and the host its clients
 * (Playwright's `page` / `request`, the fixture's own health check) address.
 *
 * WHY THE LITERAL IPv4 LOOPBACK, NOT `localhost` — do not revert this. On an IPv4-only
 * machine, a CI runner for one, a client's first connection to `localhost` waits
 * several seconds under the pinned Playwright (`::1` is tried first and silently
 * dropped, then IPv4), which can double the time of a suite that boots a server per
 * test. A dual-stack laptop never shows it, which is exactly why it would be easy to
 * "tidy" back.
 *
 * Binding and addressing must move TOGETHER: cookies are host-scoped, so a
 * session minted on `localhost` is never sent to `127.0.0.1`, and the server
 * publishes its bound origin as the base of every link it mints (reset links,
 * short links). A spec that passes its own `SOVRIUM_BIND_HOST` keeps it: see
 * {@link clientHostForServerEnv} for how the client address follows it.
 *
 * ONE EXCEPTION, the strict transport posture. A spec that declares a public `BASE_URL`
 * (or a non-loopback `SOVRIUM_BIND_HOST`) makes the server issue `Secure` cookies, and
 * Playwright's request cookie jar sends a `Secure` cookie over plain `http` to
 * `localhost` and nowhere else — not to `127.0.0.1` (`isLocalHostname` in
 * playwright-core). Those specs therefore keep the product-default bind and address
 * `localhost`. That name is two addresses, and another program can hold the same port on
 * the other one: `./localhost-address` keeps the clients on the address the server binds.
 */
export const TEST_SERVER_BIND_HOST = '127.0.0.1'

/**
 * Mirror of the server's own loopback test (`isLoopbackHost` in
 * `security-posture.ts`): `localhost`, `127.0.0.0/8` and `::1` are loopback;
 * the wildcards `0.0.0.0` / `::` are not.
 */
function isLoopbackHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
  if (normalized === '' || normalized === 'localhost' || normalized === 'localhost.localdomain')
    return true
  if (normalized === '::1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized)
}

/**
 * True when a server booted with `env` runs the STRICT transport posture —
 * `Secure` cookies and an enforced CSRF origin check. Mirrors
 * `isTransportRelaxed` / `resolveBindHostname` in `security-posture.ts`: the
 * master opt-out (`1` or `true`) relaxes everything, otherwise the `BASE_URL` host wins over
 * `SOVRIUM_BIND_HOST`, and anything but a loopback host is strict.
 */
function isStrictTransportPosture(env: Readonly<Record<string, string | undefined>>): boolean {
  // Value-keyed like the server: only `1` or `true` relaxes. Any other
  // non-empty value refuses the boot, so treating it as strict is harmless.
  if (/^(?:1|true)$/i.test((env.SOVRIUM_ALLOW_INSECURE ?? '').trim())) return false
  const baseUrlHost = ((): string | undefined => {
    if (!env.BASE_URL) return undefined
    try {
      return new URL(env.BASE_URL).hostname
    } catch {
      return undefined
    }
  })()
  return !isLoopbackHost(baseUrlHost ?? specifiedBindHost(env) ?? '')
}

/**
 * Whether the harness should pin `SOVRIUM_BIND_HOST` to {@link TEST_SERVER_BIND_HOST}
 * for a server whose spec-supplied environment is `specEnv`: yes, unless the
 * spec chose a bind itself or runs the strict posture (see the exception on
 * {@link TEST_SERVER_BIND_HOST}).
 */
export function shouldPinLoopbackBind(
  specEnv: Readonly<Record<string, string | undefined>>
): boolean {
  return specEnv.SOVRIUM_BIND_HOST === undefined && !isStrictTransportPosture(specEnv)
}

/**
 * The bind host an environment names, resolved the way the server resolves it
 * (`resolveBindHost`): a non-empty `SOVRIUM_BIND_HOST`, else `undefined` (the
 * product default, `localhost`). `HOSTNAME` is not read: the server ignores it.
 */
function specifiedBindHost(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const declared = env.SOVRIUM_BIND_HOST?.trim()
  return declared !== undefined && declared !== '' ? declared : undefined
}

/**
 * The environment that pins a spawned server to {@link TEST_SERVER_BIND_HOST}:
 * `SOVRIUM_BIND_HOST`. `HOSTNAME` is blanked, not as a bind (the server never
 * reads it as one) but so an address a runner left in it never prints the boot's
 * one-line notice that `HOSTNAME` is no longer read.
 */
export const PINNED_LOOPBACK_BIND_ENV = {
  SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
  HOSTNAME: '',
} as const

/**
 * The host a client should dial for a server started with `env` (the complete
 * environment the server sees).
 *
 * Strict posture → `localhost`, the only host Playwright sends `Secure` cookies
 * to over `http`. Otherwise it follows the bind, resolved as the server
 * resolves it (`SOVRIUM_BIND_HOST`, else `localhost`): an unset bind is the product
 * default `localhost`, a wildcard bind accepts on loopback and is dialled there,
 * any other host is dialled as given.
 */
export function clientHostForServerEnv(env: Readonly<Record<string, string | undefined>>): string {
  if (isStrictTransportPosture(env)) return 'localhost'
  const bindHost = specifiedBindHost(env)
  if (bindHost === undefined || bindHost === '') return 'localhost'
  if (bindHost === '0.0.0.0') return TEST_SERVER_BIND_HOST
  if (bindHost === '::' || bindHost === '[::]') return '[::1]'
  return bindHost.includes(':') && !bindHost.startsWith('[') ? `[${bindHost}]` : bindHost
}

/**
 * Global PostgreSQL container and database template manager
 * Initialized once per test run, shared across all workers
 */
let globalTemplateManager: DatabaseTemplateManager | null = null

/**
 * Global process registry to track all spawned server processes
 * Used for emergency cleanup in case tests crash before fixture teardown
 */
const activeServerProcesses = new Set<ChildProcess>()

/**
 * Captures stdout + stderr from a spawned CLI server process for the lifetime
 * of the test, so post-startup failures (uncaught exceptions in action
 * handlers, cron lifecycle errors, etc.) can be attached to the Playwright
 * report when a test fails. Without this re-attach, `waitForServerPort`
 * removes its listeners after the port banner appears and any subsequent
 * server output is dropped — making `webhook returned 500` opaque on CI.
 *
 * Bounded by a sliding-window cap so a noisy server cannot exhaust worker
 * memory: oldest chunks are evicted once the cap is reached. The cap is
 * generous (512 KB) because diagnostic value scales with context — a stack
 * trace alone is rarely enough; the lines BEFORE the trace usually contain
 * the failing request URL or input.
 */
const SERVER_LOG_BUFFER_MAX_BYTES = 512 * 1024

export class ServerLogBuffer {
  private readonly chunks: {
    stream: 'stdout' | 'stderr'
    timestamp: number
    text: string
  }[] = []
  private bytes = 0

  append(stream: 'stdout' | 'stderr', data: Buffer): void {
    const text = data.toString()
    if (text.length === 0) return
    this.chunks.push({ stream, timestamp: Date.now(), text })
    this.bytes += text.length
    while (this.bytes > SERVER_LOG_BUFFER_MAX_BYTES && this.chunks.length > 1) {
      const dropped = this.chunks.shift()!
      this.bytes -= dropped.text.length
    }
  }

  isEmpty(): boolean {
    return this.chunks.length === 0
  }

  /**
   * The raw captured text — stdout and stderr interleaved in arrival order,
   * with no per-chunk annotation.
   *
   * Separate from {@link format} because the two have different readers.
   * `format()` is for a HUMAN opening a failure attachment, so it prefixes
   * every line with a stream tag and a relative timestamp. `text()` is for a
   * SPEC asserting on what the server actually printed, where those prefixes
   * would have to be parsed back off — and where a line the server wrote
   * across two chunks must read as one line rather than two.
   */
  text(): string {
    return this.chunks.map((chunk) => chunk.text).join('')
  }

  /**
   * Format buffered chunks into the body of a Playwright attachment so the
   * stderr/stdout interleave is readable when a test fails. The reader's job
   * is to spot the actual server-side exception (typically a stack trace on
   * stderr) without scrolling through the entire stdout request log.
   */
  format(): string {
    return formatServerLog(this.chunks)
  }
}

const formatServerLog = (
  chunks: readonly { stream: 'stdout' | 'stderr'; timestamp: number; text: string }[]
): string => {
  if (chunks.length === 0) return ''
  const start = chunks[0]!.timestamp
  const totalBytes = chunks.reduce((acc, c) => acc + c.text.length, 0)
  const lines: string[] = [
    `=== Server log (${String(chunks.length)} chunks, ${String(totalBytes)} bytes) ===`,
    `=== Times are ms relative to first captured chunk ===`,
    '',
  ]
  for (const chunk of chunks) {
    const delta = chunk.timestamp - start
    const tag = chunk.stream === 'stderr' ? '[stderr]' : '[stdout]'
    for (const rawLine of chunk.text.split('\n')) {
      if (rawLine.trim() === '') continue
      lines.push(`+${String(delta).padStart(6, ' ')}ms ${tag} ${rawLine}`)
    }
  }
  return lines.join('\n')
}

/**
 * Helper function to extract port from server output.
 *
 * The host is deliberately a WILDCARD rather than the literal `localhost`. The banner
 * is built as `http://${hostname}:${port}` from the resolved bind host (`server.ts`),
 * so `SOVRIUM_BIND_HOST=0.0.0.0` — the ordinary container bind — prints
 * `http://0.0.0.0:PORT`, which a `localhost`-only pattern can never match. Every such
 * boot would therefore fail as "Server did not start within 20000ms", which is
 * indistinguishable from a genuine hang. Binding the wildcard still accepts on
 * loopback, so the port alone is all the caller needs — the host is informational.
 *
 * Anchored on the `listening on <url>` line rather than on a bare `http://…:PORT` match
 * anywhere in the buffer: with the host generalised, an unanchored pattern would
 * happily match the first URL of any shape the boot log happens to carry. That line is
 * emitted next to `renderStartup` under the same `!config.silent` guard.
 * `specs/fixtures/schema-management.ts` already anchors the same way.
 */
function extractPortFromOutput(output: string): number | null {
  const match = output.match(/listening on https?:\/\/[^\s/:]+:(\d+)/)
  return match?.[1] ? parseInt(match[1], 10) : null
}

/**
 * Helper function to check if DEBUG logging is enabled for a given namespace
 * Supports wildcards and comma-separated namespaces like debug package
 * Examples:
 *   DEBUG=* (all)
 *   DEBUG=sovrium:* (all sovrium namespaces)
 *   DEBUG=sovrium:server (specific namespace)
 *   DEBUG=sovrium:server,sovrium:auth (multiple namespaces)
 */
function shouldLogDebug(namespace: string): boolean {
  const DEBUG = process.env.DEBUG
  if (!DEBUG) return false
  if (DEBUG === '*') return true

  const patterns = DEBUG.split(',').map((p) => p.trim())
  return patterns.some((pattern) => {
    if (pattern === '*') return true
    if (pattern.endsWith(':*')) {
      const prefix = pattern.slice(0, -2)
      return namespace.startsWith(prefix)
    }
    return namespace === pattern
  })
}

/** `waitForServerPort`'s default budget, in 100 ms attempts: 30 s on CI, 20 s locally. */
const DEFAULT_PORT_WAIT_ATTEMPTS = process.env.CI ? 300 : 200

/**
 * Helper function to wait for server to be ready and extract port Supports DEBUG
 * environment variable for filtering server logs Set DEBUG=sovrium:server to see all
 * server output during tests
 */
async function waitForServerPort(
  serverProcess: ChildProcess,
  maxAttempts?: number
): Promise<number> {
  // 300 × 100ms = 30s on CI, 200 × 100ms = 20s locally.
  //
  // 5s locally is too short for a config the size of a real business app (about 15
  // tables plus automations): readiness here is the LAST line of boot, the `listening
  // on` banner, so under six parallel workers a perfectly healthy boot can get as far
  // as `[CSS] Compiled and cached` and be killed for not having bound yet. Such a
  // failure reads `Server did not start within 5000ms`, like a product defect.
  //
  // Raising this cannot mask a real failure: a server that genuinely cannot
  // start EXITS, and `onExit` below rejects immediately with its output; a
  // spawn failure rejects via `error`. This budget only ever governs the
  // slow-but-healthy case.
  //
  // 20s, not CI's 30s, so a single-boot test still surfaces THIS error — which
  // carries the server output — rather than a bare `Test timeout of 30000ms
  // exceeded`. That only holds for a test that boots once: some specs boot a
  // dozen servers inside one 30s test, and there the outer timeout wins no
  // matter what this value is. Raising the budget still cannot make such a test
  // fail when it would otherwise have passed — time spent per boot is
  // `min(actual, budget)`, so a larger budget only ever lets more boots
  // succeed. Specs can raise it further via `serverStartMaxAttempts`.
  const effectiveMaxAttempts = maxAttempts ?? DEFAULT_PORT_WAIT_ATTEMPTS

  return new Promise((resolve, reject) => {
    let attempts = 0
    let settled = false
    const outputBuffer: string[] = []
    const debugEnabled = shouldLogDebug('sovrium:server')

    const cleanup = () => {
      clearInterval(interval)
      serverProcess.removeListener('exit', onExit)
    }

    const checkOutput = (data: Buffer, stream: 'stdout' | 'stderr') => {
      const output = data.toString()
      outputBuffer.push(output)

      // Display server logs if DEBUG is enabled
      if (debugEnabled) {
        const prefix = stream === 'stderr' ? '[SERVER:ERR]' : '[SERVER:OUT]'
        // Split by lines and prefix each line
        output
          .split('\n')
          .filter((line) => line.trim())
          .forEach((line) => {
            console.log(`${prefix} ${line}`)
          })
      }

      if (!settled) {
        const port = extractPortFromOutput(outputBuffer.join(''))
        if (port) {
          settled = true
          cleanup()
          resolve(port)
        }
      }
    }

    serverProcess.stdout?.on('data', (data) => checkOutput(data, 'stdout'))
    serverProcess.stderr?.on('data', (data) => checkOutput(data, 'stderr'))

    serverProcess.on('error', (error) => {
      if (!settled) {
        settled = true
        cleanup()
        reject(new Error(`${SPAWN_FAILED} ${error.message}`))
      }
    })

    const interval = setInterval(() => {
      attempts++
      if (attempts >= effectiveMaxAttempts && !settled) {
        settled = true
        cleanup()
        // Named a timeout in so many words: a spec expecting a refusal reads
        // "the boot timed out", not a sentence mismatch with no cause.
        reject(
          new Error(
            `${PORT_WAIT_TIMEOUT} ${effectiveMaxAttempts * 100}ms: the boot timed out, ` +
              `neither listening nor exiting (not a refusal). Output: ${outputBuffer.join('\n')}`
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
}

/**
 * Upper bound on the post-boot `/api/health` probe. See the call site for why
 * an unbounded fetch here is the difference between a diagnosable failure and
 * a silent multi-minute stall.
 */
const HEALTH_CHECK_TIMEOUT_MS = 30_000

/**
 * Get or create global database template manager
 * Lazily initializes on first use
 */
export async function getTemplateManager(): Promise<DatabaseTemplateManager> {
  if (globalTemplateManager) {
    return globalTemplateManager
  }

  // Check if running in global setup context (connection URL in env)
  const connectionUrl = process.env.TEST_DATABASE_CONTAINER_URL
  if (!connectionUrl) {
    throw new Error(
      'Database container not initialized. Ensure globalSetup is configured in playwright.config.ts'
    )
  }

  // Create template manager (template already created in global setup)
  globalTemplateManager = new DatabaseTemplateManager(connectionUrl)
  return globalTemplateManager
}

/**
 * Helper function to kill process tree (parent + all children)
 * More reliable than just killing parent process
 */
async function killProcessTree(pid: number): Promise<void> {
  try {
    // On macOS/Linux: kill entire process group
    if (process.platform === 'darwin' || process.platform === 'linux') {
      // Use negative PID to kill process group
      process.kill(-pid, 'SIGKILL')
    } else {
      // Windows: use taskkill
      const { execSync } = await import('node:child_process')
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' })
    }
  } catch {
    // Process might already be dead, ignore errors
  }
}

/**
 * How long a TEARDOWN ({@link stopServer}) waits for a SIGTERM'd server to exit
 * on its own before SIGKILL.
 *
 * An idle server exits in tens of milliseconds and the timer never fires. A server with
 * automation runs under way closes them first (each recorded as interrupted, its
 * rollback done, the operators told), which can take a second or more on a loaded
 * machine: it may well be killed here half-way. That is accepted in a teardown, where
 * nothing reads what it leaves, and is why the value stays short: the suite does not
 * wait for work nobody asserts on. A stop whose outcome a spec reads goes through
 * {@link stopServerGracefully}.
 */
const STOP_SERVER_GRACE_MS = 500

/**
 * How long {@link stopServerGracefully} waits for the exit: just above the
 * product's own shutdown watchdog (`SHUTDOWN_WATCHDOG_MS`, 5 s, in
 * `src/infrastructure/server/lifecycle.ts`), so a server that cannot stop ends
 * itself, with its reason in its log, before the harness kills it.
 * `server-stop.test.ts` holds the two in that order.
 */
export const GRACEFUL_STOP_TIMEOUT_MS = 6000

/** How long `stopServer` waits for the `exit` of a server it SIGKILLed. */
const STOP_SERVER_EXIT_WAIT_MS = 5000

/**
 * Count of servers that had to be SIGKILLed in this Playwright worker.
 * Reported in the `[e2e-fixture]` warning so a CI log can be grepped for
 * shutdown regressions: `grep -c '\[e2e-fixture\] pid' <job-log>` should stay
 * close to 0 (a teardown may catch a server still closing its automation runs).
 */
let forcedKillCount = 0

/**
 * Send `signal` to a spawned server and wait for it to exit ON ITS OWN.
 *
 * Unlike {@link stopServer}, which treats SIGKILL as a routine fallback and
 * always resolves, the SIGKILL here is a LEAK GUARD that THROWS: reaching it
 * means the process did not exit in time, and that is precisely the failure this
 * helper exists to assert against. In other words, calling this IS the
 * assertion "the server exits on SIGTERM" — a spec needs no further check
 * beyond the returned exit code.
 *
 * Resolves immediately if the process has already exited (its `exit` event has
 * fired and will not fire again), so a redundant call cannot hang until the
 * timeout and report a misleading failure.
 *
 * @param proc - The spawned server process to signal.
 * @param options.signal - Signal to send. Default `SIGTERM`.
 * @param options.timeoutMs - How long to wait for a self-exit before force
 *   killing and rejecting. Default 2000 ms.
 * @returns The observed exit code / terminating signal and how long the exit
 *   took, so a spec can additionally assert on shutdown latency.
 * @throws If the process is still alive after `timeoutMs` (after force killing
 *   the whole process tree, so the leak does not outlive the test).
 * @public
 */
export async function awaitGracefulExit(
  proc: ChildProcess,
  options: { signal?: NodeJS.Signals; timeoutMs?: number } = {}
): Promise<{ exitCode: number | null; signal: NodeJS.Signals | null; durationMs: number }> {
  const signal = options.signal ?? 'SIGTERM'
  const timeoutMs = options.timeoutMs ?? 2000
  const startedAt = Date.now()

  // Already exited: the `exit` event fired before we were called and will not
  // fire again, so listening for it would hang until the timeout.
  if (proc.exitCode !== null || proc.signalCode !== null) {
    activeServerProcesses.delete(proc)
    return { exitCode: proc.exitCode, signal: proc.signalCode, durationMs: 0 }
  }

  return new Promise((resolve, reject) => {
    let settled = false

    const timeoutId = setTimeout(async () => {
      if (settled) return
      settled = true
      proc.removeListener('exit', onExit)
      const pid = proc.pid
      if (pid) {
        await killProcessTree(pid)
      }
      try {
        proc.kill('SIGKILL')
      } catch {
        // Process might already be dead
      }
      activeServerProcesses.delete(proc)
      reject(
        new Error(
          `process ${proc.pid} did not exit within ${timeoutMs}ms after ${signal} and was killed: ` +
            'whatever it was still closing is left half done'
        )
      )
    }, timeoutMs)

    function onExit(code: number | null, terminatingSignal: NodeJS.Signals | null): void {
      if (settled) return
      settled = true
      clearTimeout(timeoutId)
      activeServerProcesses.delete(proc)
      resolve({ exitCode: code, signal: terminatingSignal, durationMs: Date.now() - startedAt })
    }

    proc.once('exit', onExit)

    try {
      proc.kill(signal)
    } catch (error) {
      settled = true
      clearTimeout(timeoutId)
      proc.removeListener('exit', onExit)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * The graceful stop a SPEC asks for (`peer.stop()`, `stopPreviousFirst`…):
 * SIGTERM, then the real exit, so what the spec reads next is what the stop
 * left and not what a kill interrupted.
 *
 * Throws when the server had to be killed, or when it ended with anything but
 * exit code 0 (its own watchdog gave the shutdown up, or its stop failed): in
 * both cases its shutdown did not finish, and a spec reading on would blame the
 * product's data for it. A server already gone is left alone, however it went.
 *
 * A teardown uses {@link stopServer} instead: short, and never throwing.
 */
export async function stopServerGracefully(
  serverProcess: ChildProcess,
  timeoutMs = GRACEFUL_STOP_TIMEOUT_MS
): Promise<void> {
  if (serverProcess.exitCode !== null || serverProcess.signalCode !== null) return
  const { exitCode, signal } = await awaitGracefulExit(serverProcess, { timeoutMs })
  if (exitCode !== 0) {
    throw new Error(
      `process ${serverProcess.pid} did not finish its graceful stop: it ended with ` +
        `${exitCode === null ? `signal ${String(signal)}` : `exit code ${exitCode}`}, not exit code 0`
    )
  }
}

/**
 * TEARDOWN of a server: nothing reads what it leaves behind. A stop whose
 * outcome a spec reads is {@link stopServerGracefully}.
 * - Tries SIGTERM first (graceful shutdown)
 * - Falls back to SIGKILL after {@link STOP_SERVER_GRACE_MS}
 * - Kills entire process tree to prevent zombie child processes
 * - Removes from global registry
 *
 * A server reaching the SIGKILL fallback was still stopping (it had automation
 * runs to close, or the machine is loaded) or, if every test prints it, no
 * longer honours SIGTERM. Teardown does NOT fail the test (a failing teardown
 * would mask the real assertion), it emits an `[e2e-fixture]` warning instead.
 * Use {@link awaitGracefulExit} when the exit itself is what a spec needs to
 * assert.
 *
 * Returns immediately for a process that has ALREADY exited (after
 * {@link awaitGracefulExit}, or after `sovrium stop` reaped it). Re-arming
 * `once('exit')` on such a child registers a listener that can never fire, so
 * the grace timer would always elapse and report a bogus "still stopping"
 * warning against a process that is already gone.
 */
export async function stopServer(serverProcess: ChildProcess): Promise<void> {
  // Already exited: `exit` has fired and will not fire again.
  if (serverProcess.exitCode !== null || serverProcess.signalCode !== null) {
    activeServerProcesses.delete(serverProcess)
    return
  }

  return new Promise((resolve) => {
    let resolved = false
    let timeoutId: NodeJS.Timeout | null = null

    const cleanup = () => {
      if (!resolved) {
        resolved = true
        if (timeoutId) clearTimeout(timeoutId)

        activeServerProcesses.delete(serverProcess)
        resolve()
      }
    }

    // Listen for exit event
    serverProcess.once('exit', cleanup)

    // Try graceful shutdown with SIGTERM
    try {
      serverProcess.kill('SIGTERM')
    } catch {
      // Process might already be dead
      cleanup()
      return
    }

    // Force kill after the grace period if still running
    timeoutId = setTimeout(async () => {
      if (!resolved) {
        forcedKillCount += 1
        console.warn(
          `[e2e-fixture] pid ${serverProcess.pid} was still stopping ${STOP_SERVER_GRACE_MS}ms after SIGTERM — SIGKILL sent (${forcedKillCount} this worker)`
        )
        try {
          // Kill entire process tree (more reliable than just parent)
          if (serverProcess.pid) {
            await killProcessTree(serverProcess.pid)
          }
          // Also try direct SIGKILL as fallback
          serverProcess.kill('SIGKILL')
        } catch {
          // Process might already be dead
          cleanup()
          return
        }
        // Resolve on the `exit` itself, so nothing touches the server's
        // database while it is still dying (a failed boot is stopped here
        // before its spec drops that database). Bounded: an exit that never
        // comes is reported, not waited for.
        setTimeout(() => {
          if (!resolved) {
            console.warn(
              `[e2e-fixture] pid ${serverProcess.pid} had not exited ${STOP_SERVER_EXIT_WAIT_MS}ms after SIGKILL`
            )
            cleanup()
          }
        }, STOP_SERVER_EXIT_WAIT_MS)
      }
    }, STOP_SERVER_GRACE_MS)
  })
}

/**
 * Emergency cleanup: Kill all active server processes
 * Called by global teardown or can be invoked manually
 * Useful for cleaning up zombie processes left by crashed tests
 * @public
 */
export async function killAllServerProcesses(): Promise<void> {
  if (activeServerProcesses.size === 0) {
    return
  }

  const killPromises = Array.from(activeServerProcesses).map((process) => stopServer(process))
  await Promise.allSettled(killPromises)

  // Safety net for a server this worker spawned and then lost track of — a
  // crashed test leaves its process out of `activeServerProcesses`.
  //
  // SCOPED TO THIS WORKTREE. A kill by COMMAND LINE would match every worktree on the
  // machine, since all run the same one: it would SIGKILL a neighbour's preview server
  // or in-flight E2E run, which surfaces there as exit 137 with no diagnostic and reads
  // as a flaky test. The sweep therefore resolves each candidate's cwd and kills BY
  // PID, only inside `git rev-parse --show-toplevel`. Awaited: the sweep signals
  // nothing until its `ps`/`lsof` probes have answered.
  await killBunServersInThisWorktree()
}

/**
 * Admin bootstrap configuration options
 */
export interface AdminBootstrapOptions {
  readonly email?: string
  readonly password?: string
  readonly name?: string
}

/**
 * One file to seed into the AI knowledge directory before server start.
 * Mirrors the `knowledgeFiles` fixture option on `startServerWithSchema`.
 */
export interface KnowledgeFileSeed {
  readonly path: string
  readonly content: string
}

/**
 * Write the given knowledge files into a fresh per-server temp directory and
 * return the directory's absolute path. The directory is created under the
 * OS temp dir so it is isolated per server instance (parallel-worker safe).
 *
 * The caller wires the returned path as `AI_KNOWLEDGE_DIR` so the app's
 * startup knowledge sync (`knowledge-sync.ts`) discovers and ingests these
 * files. Relative `file.path` values may include subdirectories — parent
 * directories are created as needed.
 */
async function seedKnowledgeDir(files: ReadonlyArray<KnowledgeFileSeed>): Promise<string> {
  const knowledgeDir = await mkdtemp(join(tmpdir(), 'sovrium-knowledge-'))
  await Promise.all(
    files.map(async (file) => {
      const target = join(knowledgeDir, file.path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, file.content, 'utf-8')
    })
  )
  return knowledgeDir
}

/**
 * Helper function to start the CLI server with given app schema
 * Uses port 0 to let Bun automatically select an available port
 *
 * On CI the boot is attempted twice, but ONLY when the first failure carries a
 * transient signature (see `isTransientStartupFailure` in
 * `./server-startup-signatures`). A deterministic failure — above all a config
 * refusal, which several hundred `rejects` assertions across the suite depend
 * on — is re-thrown immediately, because a second spawn is guaranteed to fail
 * identically and costs another CLI boot plus the 1 s settle pause.
 *
 * The contract the rule leans on — a refusal is a signal-free exit 1 with no infrastructure
 * markers in its output — is pinned by `src/cli/commands/start.test.ts` rather than assumed
 * here.
 *
 * @param rateLimitWindowSeconds - Override rate limit window (default: 10s for tests).
 *   Set to 10s to accommodate bcrypt overhead on CI where sequential auth requests are slow.
 */
export async function startCliServer(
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
    /**
     * SQLite database file path. When set, the server runs in SQLite mode via
     * `DATABASE_URL=file:<path>` and the Postgres `databaseUrl` is ignored — the
     * two engines are mutually exclusive. When omitted, the server uses the
     * `databaseUrl` Postgres connection (the historical default).
     */
    sqlitePath?: string
    /**
     * Raw `DATABASE_URL` emitted verbatim (no `file:` wrapping). Takes
     * precedence over `sqlitePath` and the positional `databaseUrl`. Lets specs
     * exercise the full scheme grammar — `file:`, `sqlite:`, `:memory:`, and
     * the rejection cases (unknown scheme / bare path), which surface as a
     * deterministic boot failure.
     */
    rawDatabaseUrl?: string
    /**
     * The server's `SOVRIUM_DATA_DIR` — see {@link buildServerEnv}. An explicit
     * `env.SOVRIUM_DATA_DIR` still wins.
     */
    dataDir?: string
    /**
     * Override the server-start budget passed to `waitForServerPort`
     * (attempts × 100ms). Defaults to 200 locally / 300 on CI when omitted,
     * twice that for a boot on a database the spec named (`env.DATABASE_URL`),
     * which gets no second attempt.
     * Raise it for specs whose boot is legitimately heavy (e.g. `runTypescript`
     * validation loads the TS compiler + lib.*.d.ts before binding the port).
     */
    serverStartMaxAttempts?: number
    /** What runs the child; defaults to the test's pin (see `./spawn-sovrium`). */
    runtime?: ServerRuntime
  }
): Promise<{
  process: ChildProcess
  url: string
  port: number
  logBuffer: ServerLogBuffer
}> {
  // Retry once on a transient startup failure (resource exhaustion, port races,
  // or a host that suspended mid-run and invalidated the storage pre-flight's
  // SigV4 signature — see TRANSIENT_OUTPUT in ./server-startup-signatures).
  //
  // It applies locally as on CI, since one host sleep would otherwise turn into dozens
  // of hard failures. The retry is gated by `isTransientStartupFailure`, an explicit
  // allow-list, so a deterministic config refusal still breaks out on the first attempt
  // and the several hundred `rejects` assertions in the suite pay nothing.
  //
  // Never on a database the spec named itself (`env.DATABASE_URL`). The harness cannot
  // reset it, and the first attempt may have left it half initialised: a boot on an
  // empty database migrates it from nothing, which under load can outlast the port
  // wait, so a second attempt would stall on the same database, and the spec's cleanup
  // would then drop it under a boot still initialising it. Such a boot gets ONE attempt
  // with the time the two had (unless the spec set `serverStartMaxAttempts`), and its
  // process is gone (`stopServer` waits for its exit) before the rejection reaches the
  // spec.
  const namedDatabase = options?.env?.DATABASE_URL !== undefined
  const maxAttempts = namedDatabase ? 1 : 2
  const bootOptions =
    namedDatabase && options?.serverStartMaxAttempts === undefined
      ? { ...options, serverStartMaxAttempts: 2 * DEFAULT_PORT_WAIT_ATTEMPTS }
      : options
  let lastError: Error | undefined

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await startCliServerOnce(
        appSchema,
        databaseUrl,
        adminBootstrap,
        rateLimitWindowSeconds,
        bootOptions
      )
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      const transient = attempt < maxAttempts ? isTransientStartupFailure(lastError) : undefined
      if (!transient) break
      console.warn(`[e2e-fixture] startCliServer retry (transient: ${transient})`)
      // Brief pause before retry to let resources settle
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }

  throw lastError!
}

/**
 * Build the environment a Sovrium test server runs under.
 *
 * Extracted so the SPAWNED path (`startCliServerOnce`) and the IN-PROCESS path
 * (`specs/fixtures/server-inprocess.ts`) derive their environment from ONE
 * source. Duplicating this block would let the two modes drift apart silently —
 * the in-process server would boot under a subtly different environment than the
 * spawned one it is meant to be indistinguishable from.
 *
 * `SOVRIUM_CSS_FILE` is the entry that matters most to the in-process caller. Without
 * it every boot recompiles Tailwind, which makes each boot slower and grows the
 * worker's memory by tens of megabytes a boot.
 *
 * Returns `lockDir` and `knowledgeDir` alongside the env because both are temp
 * directories the CALLER owns and must clean up after the server stops.
 */
export async function buildServerEnv(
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
): Promise<{
  env: Record<string, string>
  lockDir: string
  knowledgeDir: string | undefined
}> {
  // Configure SMTP to use Mailpit for all email sending
  const mailpit = new MailpitHelper()
  const smtpEnv = mailpit.getSmtpEnv('noreply@sovrium.com', { fromName: 'Sovrium' })

  // Configure AI mock server (always-on by default, like SMTP).
  // Share the per-test AiTestHelper so the server's testId matches the test's
  // assertion helper (enables ai.getLastRequest() to observe server-side calls).
  const aiEnv = options?.useAi !== false ? (options?.ai ?? new AiTestHelper()).getEnv() : {}

  // Configure S3-compatible storage via MinIO (always-on by default, like SMTP).
  // Use the provided per-test fixture's bucket so the server's writes land in
  // the same isolated bucket the test fixture asserts against.
  const storageEnv = storageSettingsOf(
    options?.useStorage !== false
      ? (options?.storage ?? new StorageTestHelper()).getEnv()
      : undefined,
    options?.env
  )

  // Isolate lock file per server instance to allow parallel test workers
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))

  // Seed AI knowledge files (US-AI-RAG-DOCUMENT-KNOWLEDGE). When a spec passes
  // `knowledgeFiles`, write them into a fresh per-server temp directory and
  // expose its absolute path as AI_KNOWLEDGE_DIR. This is applied LAST in the
  // env object so it overrides any relative `AI_KNOWLEDGE_DIR` placeholder the
  // spec set in `options.env` — the on-disk directory the app ingests is the
  // one the fixture actually created.
  const knowledgeDir =
    options?.knowledgeFiles && options.knowledgeFiles.length > 0
      ? await seedKnowledgeDir(options.knowledgeFiles)
      : undefined

  // Database engine selection — a single `DATABASE_URL` is scheme-discriminated
  // by the dialect resolver (`postgres://` → Postgres; `file:`/`sqlite:`/
  // `:memory:` → SQLite; unset → default SQLite). Precedence:
  //   1. `rawDatabaseUrl` — emitted verbatim, for scheme-grammar + rejection specs.
  //   2. `sqlitePath`     — wrapped as `file:<path>` to force SQLite at that file.
  //   3. `databaseUrl`    — the positional Postgres connection (historical default).
  const databaseEnv: Record<string, string> = options?.rawDatabaseUrl
    ? { DATABASE_URL: options.rawDatabaseUrl }
    : options?.sqlitePath
      ? { DATABASE_URL: `file:${options.sqlitePath}` }
      : databaseUrl
        ? { DATABASE_URL: databaseUrl }
        : {}

  // E2BIG hardening: spreading the full `process.env` into the spawned child exceeds
  // Linux ARG_MAX (~2 MiB) on CI runners where the runner's own variables balloon the
  // parent env past the limit → `spawn E2BIG` on every CLI-server-spawning spec. Pass
  // only the subset the CLI server actually needs from the parent; per-spec settings
  // (NODE_ENV, DATABASE_URL, *_PORT, options.env) are applied on top of this base
  // below, so behaviour is unchanged locally.
  const PARENT_ENV_ALLOWLIST = [
    'PATH',
    'HOME',
    'USER',
    'SHELL',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TMPDIR',
    'TMP',
    'TEMP',
    'TERM',
    'TZ',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'NODE_PATH',
    'NODE_OPTIONS',
    'FORCE_COLOR',
    'DEBUG',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    // The two Chrome sandbox opt-outs (ADR-043): the browser automation's and the
    // document renderer's. CI sets both because its runner cannot give Chrome its
    // sandbox; each is forwarded only when the harness itself has it, so a local run
    // keeps the product default (sandbox on). They travel TOGETHER to every spawned
    // server: one Chrome serves the whole process, so a server that enables the browser
    // with only one of the two refuses to boot (`browser_config_conflict`). Elsewhere
    // they are inert. A spec testing that refusal sets them apart explicitly.
    'BROWSER_NO_SANDBOX',
    'RENDERER_NO_SANDBOX',
    // An operator's automation concurrency (`concurrency-limit.ts`), forwarded
    // only when the harness itself has it: a perf run measures queued admission
    // with it (`AUTOMATION_CONCURRENCY_DEFAULT=1000 bun run perf:check --shape
    // automation-fanout`). Unset, every server keeps the product default.
    'AUTOMATION_CONCURRENCY_DEFAULT',
  ] as const
  // Read from `childBaseEnv()`, not `process.env`: while an in-process server is
  // live, its overlay (lock dir, `options.env` keys) sits on `process.env`, and a
  // `mode: 'spawn'` boot beside it must not inherit them (`./inprocess-env`).
  const parentEnv = childBaseEnv()
  const inheritedEnv: Record<string, string> = {}
  for (const key of PARENT_ENV_ALLOWLIST) {
    const value = parentEnv[key]
    if (value !== undefined) inheritedEnv[key] = value
  }
  // Plus anything the app/runtime reads via well-known prefixes. Defensive for
  // SOVRIUM_*/BUN_* set elsewhere in the harness (e.g. SOVRIUM_FORCE_NATIVE_FREE_CSS).
  for (const key of Object.keys(parentEnv)) {
    if (key.startsWith('SOVRIUM_') || key.startsWith('BUN_')) {
      const value = parentEnv[key]
      if (value !== undefined) inheritedEnv[key] = value
    }
  }

  // Schema-as-env hits Linux ARG_MAX (~2 MiB) for large schemas like the
  // ~5600-line `designSystemReferenceApp`: the JSON alone exceeds the kernel
  // exec-arg limit even with the parent-env allowlist above. For oversized
  // schemas, write to a temp file inside the per-server `lockDir` and pass
  // `APP_SCHEMA_FILE` — the CLI's `parseAppSchema` reads either env var
  // equivalently (see src/cli/runtime/schema-loader.ts).
  const schemaJson = JSON.stringify(appSchema)
  const schemaEnv = await (async (): Promise<Record<string, string>> => {
    if (schemaJson.length <= 100_000) return { APP_SCHEMA: schemaJson }
    const schemaFilePath = join(lockDir, 'app-schema.json')
    await writeFile(schemaFilePath, schemaJson, 'utf8')
    return { APP_SCHEMA_FILE: schemaFilePath }
  })()
  const env: Record<string, string> = {
    ...inheritedEnv,
    NODE_ENV: 'development', // Prevent production CSS check in test servers
    ...schemaEnv, // APP_SCHEMA inline OR APP_SCHEMA_FILE for huge schemas
    PORT: '0', // Let Bun select an available port
    SOVRIUM_LOCK_DIR: lockDir, // Isolate lock file per test
    // The engine's release check stays off: no test boot calls GitHub. Named
    // here, not only inherited from the worker, so it overrides any inherited
    // `SOVRIUM_*` value; a spec's `options.env` below still turns it back on.
    ...UPDATE_CHECK_OFF_ENV,
    // The install's private `.sovrium/` tree — kept reports, the encryption key, local
    // storage, config history. Unset, it resolves against the worker's cwd, i.e. the
    // checkout, and every test server booted there would share it: a fresh server would
    // answer as though it had kept the errors of earlier runs. Overrides an inherited
    // `SOVRIUM_*` value for the same reason; `options.env` below still wins.
    ...(options?.dataDir !== undefined && { SOVRIUM_DATA_DIR: options.dataDir }),
    ...databaseEnv, // DATABASE_URL — postgres:// (Postgres) or file:/sqlite:/:memory: (SQLite)
    ...smtpEnv, // Configure SMTP to use Mailpit
    ...aiEnv, // Configure AI to use mock OpenAI server
    ...storageEnv, // Configure storage to use MinIO S3
    AUTH_SECRET: 'test-secret-for-e2e-testing-32chars', // Required for auth token signing (min 32 chars)
    // Internal shared secret for the `POST /api/account/purge-due` test
    // trigger. Production leaves this unset, which 404s the route; the
    // account-deletion specs send the matching X-Internal-Scheduler-Token
    // header to exercise the GDPR Art. 17 purge deterministically.
    INTERNAL_SCHEDULER_TOKEN: TEST_INTERNAL_SCHEDULER_TOKEN,
    RATE_LIMIT_WINDOW_SECONDS: String(rateLimitWindowSeconds ?? 10), // Rate limit window for tests (10s default; accommodates bcrypt overhead on slow CI)
    // Bind the IPv4 loopback, never `localhost` — see TEST_SERVER_BIND_HOST for the reason
    // and the strict-posture exception. A spec exercising another bind
    // (`SOVRIUM_BIND_HOST=0.0.0.0`, or `''` for the product default) keeps it.
    ...(shouldPinLoopbackBind({ ...inheritedEnv, ...options?.env }) && PINNED_LOOPBACK_BIND_ENV),
    ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
      SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
    }),
    ...(adminBootstrap && {
      ...(adminBootstrap.email && { AUTH_ADMIN_EMAIL: adminBootstrap.email }),
      ...(adminBootstrap.password && { AUTH_ADMIN_PASSWORD: adminBootstrap.password }),
      ...(adminBootstrap.name && { AUTH_ADMIN_NAME: adminBootstrap.name }),
    }),
    ...options?.env,
    // AI_KNOWLEDGE_DIR points at the fixture-seeded directory (when any).
    // Applied after `options.env` so the real on-disk path always wins.
    ...(knowledgeDir ? { AI_KNOWLEDGE_DIR: knowledgeDir } : {}),
  }

  return { env, lockDir, knowledgeDir }
}

/**
 * A private data directory (`SOVRIUM_DATA_DIR`) for one test's install.
 *
 * `startServerWithSchema` mints one on a test's first boot and hands it to every
 * later boot of that test, so a restart is the same install restarting — same
 * kept reports, same storage — while the next test starts from nothing. The
 * caller owns it and removes it at teardown.
 *
 * Seeded with the suite's fixed encryption key. An unseeded directory would mint a key
 * of its own, and the worker's in-process engine — which memoises the key of its FIRST
 * boot for the whole process — would then disagree with a spawned server of the same
 * test, as would the two installs either side of a `freshDatabase` boot. The same value
 * the CLI helpers pass as `SOVRIUM_ENCRYPTION_KEY`, so a CLI child in the same test
 * agrees too. Written as the FILE, not the env var, so the server reports the source an
 * ordinary install does (`from …/encryption-key`).
 */
export async function createServerDataDir(): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  await writeFile(join(dataDir, 'encryption-key'), `${TEST_ENCRYPTION_KEY}\n`, { mode: 0o600 })
  return dataDir
}

/**
 * Single attempt to start the CLI server
 */
async function startCliServerOnce(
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
    serverStartMaxAttempts?: number
    runtime?: ServerRuntime
  }
): Promise<{
  process: ChildProcess
  url: string
  port: number
  logBuffer: ServerLogBuffer
}> {
  const { env, lockDir, knowledgeDir } = await buildServerEnv(
    appSchema,
    databaseUrl,
    adminBootstrap,
    rateLimitWindowSeconds,
    options
  )

  // Boot on port 0 (the server picks a free one) with whatever runs the CLI for
  // this test — source or the compiled binary, see `./spawn-sovrium`.
  // detached: true gives the server its own process group, isolating it from
  // Playwright worker signals and making process tree cleanup more reliable.
  // On the reference machine (`perf:check --reference-machine`), inside the confined container.
  const cli = referenceExecArgv(sovriumArgv([], { runtime: options?.runtime }))
  const serverProcess = spawn(...cli, {
    env,
    stdio: 'pipe',
    detached: true,
  })

  // Register process in global registry for emergency cleanup
  activeServerProcesses.add(serverProcess)

  // Capture stdout+stderr from the FIRST byte, before `waitForServerPort` gets a chance
  // to resolve. A buffer created after the wait would silently drop everything the
  // server prints on the way up — the startup banner, and every warning emitted during
  // layer construction (e.g. the advisory S3 bucket-reachability warning, which is the
  // only record an operator gets that storage is degraded). A spec asserting on a
  // startup log line would then have nothing to read, and a boot-time failure would
  // reach the report with its cause already discarded. `waitForServerPort` adds its own
  // `data` listeners and never removes them, so these are additive and cannot interfere
  // with port detection.
  const logBuffer = new ServerLogBuffer()
  serverProcess.stdout?.on('data', (data: Buffer) => logBuffer.append('stdout', data))
  serverProcess.stderr?.on('data', (data: Buffer) => logBuffer.append('stderr', data))

  // Ensure cleanup on process crash/exit
  serverProcess.once('exit', () => {
    activeServerProcesses.delete(serverProcess)
  })

  try {
    // Wait for server to start and extract the actual port Bun selected.
    // `serverStartMaxAttempts` (when set by a spec) raises the default budget
    // for boots that are legitimately heavy (e.g. runTypescript validation).
    const port = await waitForServerPort(serverProcess, options?.serverStartMaxAttempts)
    // Address the host the server was told to bind (127.0.0.1 unless the spec
    // overrode it), never a hard-coded `localhost` — see TEST_SERVER_BIND_HOST.
    const clientHost = clientHostForServerEnv(env)
    const url = `http://${clientHost}:${port}`
    await refuseSharedLocalhostPort({ clientHost, bindHost: env.SOVRIUM_BIND_HOST, port })

    // Single health check verification — no retry loop needed.
    // The URL appears in stdout AFTER Bun.serve() starts and all routes are initialized,
    // so when waitForServerPort() resolves, the server is already accepting connections.
    //
    // Bounded deliberately: `globalTimeout` is unset locally, so on a suspended host an
    // unbounded await would become a multi-minute stall that surfaces as a bare test
    // timeout with no cause. A healthy server answers in milliseconds here (the port
    // banner is already printed), so 30s is far above any legitimate response and far
    // below the per-test budget.
    //
    // The abort is rethrown carrying HEALTH_CHECK_FAILED rather than as a bare
    // TimeoutError, because that marker is what `isTransientStartupFailure` classifies
    // as retryable — without it the retry above would not fire on the very failure this
    // bound catches.
    const response = await fetch(`${url}/api/health`, {
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
    }).catch((cause: unknown) => {
      throw new Error(`${HEALTH_CHECK_FAILED} timeout after ${HEALTH_CHECK_TIMEOUT_MS}ms`, {
        cause,
      })
    })
    if (!response.ok) {
      throw new Error(`${HEALTH_CHECK_FAILED} ${response.status}`)
    }

    // Clean up lock dir after server stops (lock file itself removed by SIGTERM handler)
    serverProcess.once('exit', () => {
      rm(lockDir, { recursive: true, force: true }).catch(() => {})
      if (knowledgeDir) rm(knowledgeDir, { recursive: true, force: true }).catch(() => {})
    })

    announceStartedDatabase(env.DATABASE_URL)
    return { process: serverProcess, url, port, logBuffer }
  } catch (error) {
    // Cleanup on startup failure
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    if (knowledgeDir) await rm(knowledgeDir, { recursive: true, force: true }).catch(() => {})
    activeServerProcesses.delete(serverProcess)
    await stopServer(serverProcess)
    throw error
  }
}

export { generateTestDatabaseName }
