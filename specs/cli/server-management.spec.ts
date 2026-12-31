/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile, stat, rm } from 'node:fs/promises'
import { connect, createServer, type AddressInfo } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { isProcessRunning } from '@/infrastructure/server/lock-file'
import {
  captureCliCommand,
  captureRuntimeOutput,
  createTempConfigFile,
  cleanupTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import { awaitGracefulExit } from '@/specs/fixtures/server'

const LOCK_FILE = 'lock'

/**
 * Wait until `pid` is no longer a live process, up to `timeoutMs`.
 *
 * A child that has exited can linger briefly as an unreaped zombie, during
 * which `process.kill(pid, 0)` — and therefore `isProcessRunning` — still
 * reports it as alive. This short settle makes the assertion measure "the
 * server exited", not "the runtime has reaped it yet". The window is an order
 * of magnitude smaller than the defect it guards (a server that ignores
 * SIGTERM never exits at all), so it cannot mask that defect.
 */
async function waitUntilProcessExited(pid: number, timeoutMs = 500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessRunning(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return !isProcessRunning(pid)
}

/**
 * Wait for a process to exit ON ITS OWN, sending it nothing.
 *
 * `awaitGracefulExit` SENDS a signal first, which is the wrong instrument for a
 * criterion whose whole claim is that something OTHER than a signal stopped the
 * server — it would stop the server itself and every assertion downstream would
 * pass against a process the harness killed.
 *
 * `exitCode: null` at the deadline means "still running", which is the expected
 * outcome for the control (CLI-SERVER-020) and the failure for the other two.
 * The caller's `server.cleanup()` reaps whatever is left either way.
 */
async function awaitExitWithoutSignal(
  proc: { readonly exitCode: number | null; readonly signalCode: NodeJS.Signals | null },
  timeoutMs: number
): Promise<{ readonly exitCode: number | null; readonly signal: NodeJS.Signals | null }> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      return { exitCode: proc.exitCode, signal: proc.signalCode }
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return { exitCode: proc.exitCode, signal: proc.signalCode }
}

/** The atelier's books: one page, enough for a server with a real heap. */
const HEAP_BOOKS_CONFIG = [
  'name: atelier-books-heap',
  'pages:',
  '  - name: home',
  '    path: /',
  '    meta:',
  '      lang: en-US',
  '      title: Atelier Books',
  '    components:',
  '      - type: text',
  '        element: h1',
  '        content: Atelier Books',
].join('\n')

/** A memory figure as a person reads it: `84 MB`, `12.5 MiB`, `1.2G`. */
const SIZE_FIGURE = /\d+(?:[.,]\d+)?\s?(?:[KMGT]i?B|[KMGT])\b/g

/** Where a server keeps its heap snapshots: `<data dir>/heap-snapshots`. */
const heapSnapshotDir = (dataDir: string): string => join(dataDir, 'heap-snapshots')

/** Every entry of a directory, or none when it does not exist. */
async function filesIn(dir: string): Promise<readonly string[]> {
  return readdir(dir).catch(() => [])
}

/** The absolute paths of the finished `.heapsnapshot` files in a server's data dir. */
async function heapSnapshotsIn(dataDir: string): Promise<readonly string[]> {
  const dir = heapSnapshotDir(dataDir)
  return (await filesIn(dir))
    .filter((name) => name.endsWith('.heapsnapshot'))
    .map((name) => join(dir, name))
    .sort()
}

/** Poll until `count` finished snapshots are in the data dir, or fail at `timeoutMs`. */
async function waitForHeapSnapshots(
  dataDir: string,
  count: number,
  timeoutMs: number
): Promise<readonly string[]> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = await heapSnapshotsIn(dataDir)
    if (found.length >= count) return found
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`fewer than ${count} heap snapshot(s) in ${dataDir} after ${timeoutMs}ms`)
}

/**
 * The file parses as a V8 heap snapshot, the format Chrome's Memory tab loads:
 * a `snapshot.meta` describing the node fields, and non-empty nodes and strings.
 */
async function expectV8HeapSnapshot(path: string): Promise<void> {
  const parsed = JSON.parse(await readFile(path, 'utf-8')) as {
    readonly snapshot?: { readonly meta?: { readonly node_fields?: readonly string[] } }
    readonly nodes?: readonly number[]
    readonly strings?: readonly string[]
  }
  expect(parsed.snapshot?.meta?.node_fields).toEqual(expect.arrayContaining(['type', 'name']))
  expect(parsed.nodes?.length ?? 0).toBeGreaterThan(0)
  expect(parsed.strings?.length ?? 0).toBeGreaterThan(0)
}

async function fileExists(filePath: string): Promise<boolean> {
  return stat(filePath)
    .then(() => true)
    .catch(() => false)
}

async function readLockFile(dir: string): Promise<Record<string, unknown>> {
  const lockPath = join(dir, LOCK_FILE)
  const content = await readFile(lockPath, 'utf-8')
  return JSON.parse(content)
}

async function removeLockFile(dir: string): Promise<void> {
  const lockPath = join(dir, LOCK_FILE)
  await rm(lockPath, { force: true })
}

async function writeFakeLockFile(dir: string, data: Record<string, unknown>): Promise<void> {
  const lockPath = join(dir, LOCK_FILE)
  await writeFile(lockPath, JSON.stringify(data), 'utf-8')
}

/**
 * Fetch with retries to tolerate brief connection reset windows
 * (e.g. immediately after a CLI reload restarts the HTTP listener).
 */
async function fetchWithRetry(
  url: string,
  { retries = 10, delayMs = 200 }: { retries?: number; delayMs?: number } = {}
): Promise<Response> {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetch(url)
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/**
 * Poll the server until the x-sovrium-config header differs from the previous hash.
 * Returns the new hash value, or throws if the timeout is reached.
 */
async function pollForHeaderChange(
  url: string,
  previousHash: string,
  timeoutMs: number
): Promise<string> {
  const pollInterval = 200
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/`)
      const currentHash = response.headers.get('x-sovrium-config')
      if (currentHash && currentHash !== previousHash) {
        return currentHash
      }
    } catch {
      // Server may temporarily refuse connections during reload — retry
    }
    await new Promise((resolve) => setTimeout(resolve, pollInterval))
  }

  throw new Error(`Config header did not change within ${timeoutMs}ms (still: ${previousHash})`)
}

/**
 * A webhook automation answering `{ "v": <value> }` — the shape of GitHub issue
 * #147, with a webhook instead of a manual trigger so the answer is readable
 * without signing an admin in. Changing `value` changes `automations`, a
 * restart-class key.
 */
const versionWebhookConfig = (value: string): string =>
  [
    'name: reload-repro',
    'automations:',
    '  - name: version',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '      respondImmediately: false',
    '      response:',
    '        status: 200',
    `        body: { v: ${value} }`,
    '    actions:',
    '      - name: echo',
    '        type: code',
    '        operator: runTypescript',
    '        props:',
    '          code: |',
    '            async function execute() { return { done: true } }',
    '',
  ].join('\n')

/** POST the `version` webhook and return the `v` it answers. */
async function answerOfVersionWebhook(url: string): Promise<unknown> {
  const response = await fetch(`${url}/api/automations/version/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  expect(response.status).toBe(200)
  return ((await response.json()) as { readonly v?: unknown }).v
}

/** A one-page site whose only variable is its opening hours — a hot (render-only) key. */
const openingHoursPage = (hours: string): string =>
  [
    'name: boulangerie-marceau',
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    '      - type: text',
    `        content: "Horaires d'été : ${hours}"`,
    '',
  ].join('\n')

/**
 * The same page written in TypeScript, taking `ms` to load, so a reload of it is
 * still under way when the next save lands, on any machine. It creates `marker`
 * as its load begins. `component` names the component drawn: one that does not
 * exist makes a config the server refuses.
 */
const slowOpeningHours = (
  hours: string,
  ms: number,
  { marker, component = 'text' }: { readonly marker?: string; readonly component?: string } = {}
): string =>
  [
    ...(marker === undefined ? [] : [`await Bun.write(${JSON.stringify(marker)}, '')`]),
    `await Bun.sleep(${String(ms)})`,
    'export default {',
    "  name: 'boulangerie-marceau',",
    '  pages: [',
    '    {',
    "      name: 'home',",
    "      path: '/',",
    `      components: [{ type: '${component}', content: "Horaires d'été : ${hours}" }],`,
    '    },',
    '  ],',
    '}',
    '',
  ].join('\n')

/**
 * Save `10h–19h` and reload, then, while that reload is still under way, save
 * `next` and reload again: what the second command answered, and the hours the page
 * served the moment that command returned.
 */
async function reloadDuringAReload(
  configPath: string,
  url: string,
  next: string,
  env?: Record<string, string>
): Promise<{
  readonly second: Awaited<ReturnType<typeof captureCliCommand>>
  readonly servedHours: string | undefined
}> {
  const marker = join(configPath, '..', 'first-reload-began')
  await writeFile(configPath, slowOpeningHours('10h–19h', 6000, { marker }), 'utf-8')
  const first = captureCliCommand('reload', [], { env, timeout: 60_000 })
  await expect.poll(() => fileExists(marker), { timeout: 30_000 }).toBe(true)
  await writeFile(configPath, next, 'utf-8')
  const second = await captureCliCommand('reload', [], { env, timeout: 60_000 })
  const servedHours = /\d+h–\d+h/.exec(await (await fetch(`${url}/`)).text())?.[0]
  expect((await first).exitCode).toBe(0)
  return { second, servedHours }
}

/**
 * Stop the server a `sovrium restart` started. It is detached from the test
 * process, so no fixture handle reaches it: its pid is only in the lock file.
 */
async function stopRestartedServer(dir: string): Promise<void> {
  const lock = await readLockFile(dir).catch(() => undefined)
  const pid = lock?.pid
  if (typeof pid !== 'number' || !isProcessRunning(pid)) return
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  await waitUntilProcessExited(pid, 5000)
}

/** A port nothing listens on right now, chosen by the operating system. */
async function findFreePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return address.port
}

/**
 * A lock naming a live process that serves nothing: a server that half-exited,
 * or an unrelated program handed the pid after a reboot.
 *
 * The bystander is a Bun process with the DEFAULT disposition for SIGTERM and
 * SIGUSR1, both of which end it: a command that signals the pid the lock names
 * kills it, and {@link bystanderUntouched} sees it. Its port is one nothing
 * listens on.
 */
async function holdSilentLock(
  dir: string,
  configPath: string
): Promise<{
  readonly bystander: ReturnType<typeof spawn>
  readonly pid: number
  readonly port: number
}> {
  const bystander = spawn('bun', ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' })
  const pid = bystander.pid ?? 0
  const port = await findFreePort()
  await writeFakeLockFile(dir, { pid, port, configHash: 'abandoned-7c4e19', configPath })
  return { bystander, pid, port }
}

/**
 * Whether the process a stale lock named is still alive and was never signalled.
 *
 * The short settle lets a signal that DID land be reaped and reported on the
 * child handle, so a command that killed the bystander cannot pass because the
 * exit had not been observed yet.
 */
async function bystanderUntouched(
  bystander: ReturnType<typeof spawn>,
  pid: number
): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, 300))
  return bystander.signalCode === null && bystander.exitCode === null && isProcessRunning(pid)
}

/**
 * The first non-internal IPv4 address this machine reports (its LAN address,
 * or a container's own interface), or `undefined` when it has none.
 *
 * The CLI-SERVER-030 to -032 scenarios need a server bound to ONE address
 * that is neither a wildcard nor a loopback address. Reading it from the
 * machine, and skipping when there is none, keeps them off any particular
 * network: on a Linux runner the address is the container's interface. A
 * sandboxed runner may not be able to reach that address at all (a network
 * filter that allows loopback only); {@link reachableNetworkAddress} probes it,
 * and the scenarios skip there.
 */
function machineNetworkAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find((entry) => entry.family === 'IPv4' && !entry.internal)?.address
}

/**
 * {@link machineNetworkAddress}, when this process can reach a listener bound
 * there; otherwise `undefined`.
 *
 * A sandbox can drop every connection to the machine's own non-loopback
 * addresses without an error (the CI runners' network filter does: a job there
 * reaches loopback only). A server bound to such an address cannot be dialled
 * by the spec, so the scenario has no subject and skips, as on a machine with
 * no such address.
 */
async function reachableNetworkAddress(): Promise<string | undefined> {
  const address = machineNetworkAddress()
  if (address === undefined) return undefined
  const listener = createServer((socket) => socket.end())
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(0, address, resolve)
    })
    const { port } = listener.address() as AddressInfo
    return await new Promise<string | undefined>((resolve) => {
      const socket = connect({ host: address, port })
      const settle = (reached: boolean): void => {
        socket.destroy()
        resolve(reached ? address : undefined)
      }
      socket.setTimeout(2000, () => settle(false))
      socket.once('connect', () => settle(true))
      socket.once('error', () => settle(false))
    })
  } catch {
    return undefined
  } finally {
    listener.close()
  }
}

/**
 * The environment of a server bound to `address` alone. The bind is not a
 * loopback, which selects the strict transport posture; the relaxed one keeps
 * the harness dialling the bound address over plain `http`.
 */
function oneAddressEnv(address: string): Record<string, string> {
  return { SOVRIUM_BIND_HOST: address, HOSTNAME: '', SOVRIUM_ALLOW_INSECURE: '1' }
}

/** `sovrium start` bound to `address` alone, on a port the system chooses. */
function startOnOneAddress(
  configPath: string,
  address: string
): ReturnType<typeof startCliWithConfigFile> {
  return startCliWithConfigFile(configPath, {
    hostname: address,
    env: { ...oneAddressEnv(address), PORT: '0' },
  })
}

/**
 * How many times a scenario whose SUBJECT is a fixed port may reserve one.
 *
 * {@link findFreePort} has to release its probe before the server binds, and in
 * that gap a sibling worker's ephemeral bind can land on the same number: the
 * strict boot (a `PORT` that is set never moves) then refuses. `PORT=0` cannot
 * close the race here, because the port being KEPT is exactly what `restart`
 * and `reload` are asserted on. So the scenario re-reserves and boots again —
 * at most this many times in all.
 */
const FIXED_PORT_ATTEMPTS = 3

/**
 * The strict boot's busy-port refusal for one port (`portInUseMessage`), with
 * or without the holder's PID. Matching the whole sentence, and the port, is
 * what keeps {@link onAFixedPort} from turning into a blanket retry.
 */
function busyPortRefusal(port: number): RegExp {
  return new RegExp(
    `Port ${String(port)} on \\S+ is in use(?: by process \\d+)?; refusing to start`
  )
}

/**
 * Run `scenario` on a freshly reserved fixed port, and reserve another one and
 * run it again ONLY when it failed with that port's busy-port refusal — every
 * other failure, and the refusal on the last attempt, propagates unchanged.
 * `scenario` must have released whatever it started before it throws.
 */
async function onAFixedPort<T>(
  scenario: (port: number) => Promise<T>
): Promise<{ readonly port: number; readonly value: T }> {
  for (let attempt = 1; ; attempt++) {
    const port = await findFreePort()
    try {
      return { port, value: await scenario(port) }
    } catch (error) {
      const lostTheRace = error instanceof Error && busyPortRefusal(port).test(error.message)
      if (!lostTheRace || attempt >= FIXED_PORT_ATTEMPTS) throw error
    }
  }
}

/**
 * Why a `restart` onto `port` failed, when the reason is that port being busy.
 *
 * `restart` starts its replacement detached with its output discarded, so its
 * own failure says only "did not start within 10s". This runs the step its
 * guidance names — `sovrium start` in the foreground, same config, same
 * environment — and returns that output when it is the busy-port refusal, or
 * `undefined` for any other outcome (a foreground start that boots is killed
 * by the timeout, and the restart's failure then stands on its own).
 */
async function busyPortRefusalOnRestart(
  configPath: string,
  port: number,
  env: Record<string, string>
): Promise<string | undefined> {
  const probe = await captureCliCommand('start', [configPath], {
    env: { ...env, PORT: String(port) },
    timeout: 10_000,
  })
  const output = `${probe.stdout}\n${probe.stderr}`
  return busyPortRefusal(port).test(output) ? output : undefined
}

/**
 * Per-step environment threaded into every cooperating CLI spawn (server
 * start, reload, stop, restart, ...). Carries:
 *  - `SOVRIUM_LOCK_DIR` — the step's isolated lock dir, so a reload subprocess
 *    signals the right server PID instead of inheriting a worker-global value.
 *  - `PORT: '0'` — bind an ephemeral port per step. The fixture reads the
 *    actual bound port back from server stdout. Without this every step's
 *    server defaults to port 3000 and they collide: a zombie server from an
 *    earlier step keeps 3000, so `server.url` (always `localhost:3000`) points
 *    at the STALE server while the reload correctly signals the CURRENT
 *    server's PID. The polled header (the zombie's) then never changes.
 *  - `DATABASE_URL` — a step-isolated SQLite file. Without this every step
 *    shares `./.sovrium/database.db` in the worktree cwd and the version
 *    ledger accumulates across steps. Mirrors the DEC-023 block's
 *    `dec023EnvFor`.
 */
interface LockStepContext {
  readonly lockDir: string
  readonly env: Record<string, string>
}

/**
 * Run a callback with a fresh, fully isolated lock dir + database + ephemeral
 * port, cleaning up afterwards. Each lifecycle step gets its own lock file,
 * SQLite ledger, and bound port, so steps never cross-contaminate via shared
 * worker-global state or a fixed default port.
 */
async function withLockDir(fn: (ctx: LockStepContext) => Promise<void>): Promise<void> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-regression-'))
  const dbDir = await mkdtemp(join(lockDir, 'db-'))
  const env: Record<string, string> = {
    SOVRIUM_LOCK_DIR: lockDir,
    DATABASE_URL: `file:${join(dbDir, 'database.db')}`,
    PORT: '0',
  }
  try {
    await fn({ lockDir, env })
  } finally {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * E2E Tests for CLI Server Lifecycle Management
 *
 * Source: docs/user-stories/as-developer/cli/server-management.md
 */

test.describe('US-CLI-SERVER-MANAGEMENT: Server Lifecycle Management', () => {
  test.describe('Lock File on Start', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-001: should create lock file on server start with PID',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid config file and no existing lock file
        const configPath = await createTempConfigFile('name: test-server-lock', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: Server is running
            // THEN: lock file exists with PID
            const lockPath = join(lockDir, LOCK_FILE)
            const exists = await fileExists(lockPath)
            expect(exists).toBe(true)

            const lockContent = await readLockFile(lockDir)
            expect(lockContent.pid).toBeGreaterThan(0)
            expect(lockContent.port).toBe(server.port)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-002: should include config hash in lock file for change detection',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-config-hash', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: Server is running
            // THEN: The lock file contains a config hash string
            const lockContent = await readLockFile(lockDir)
            expect(lockContent.configHash).toBeDefined()
            expect(typeof lockContent.configHash).toBe('string')
            expect((lockContent.configHash as string).length).toBeGreaterThan(0)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-003: should exit and remove lock file on graceful shutdown',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a lock file
        const configPath = await createTempConfigFile('name: test-graceful-shutdown', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)
          const lockPath = join(lockDir, LOCK_FILE)

          try {
            // Verify lock file exists while running
            const existsBeforeStop = await fileExists(lockPath)
            expect(existsBeforeStop).toBe(true)

            // WHEN: The server is sent SIGTERM and left to shut itself down
            // (awaitGracefulExit throws if it has to force kill, so reaching
            // the assertions below already proves the server exited on its own)
            const { exitCode } = await awaitGracefulExit(server.process, { timeoutMs: 2000 })

            // THEN: The process exits successfully
            expect(exitCode).toBe(0)

            // AND: The lock file is removed during graceful shutdown
            const existsAfterStop = await fileExists(lockPath)
            expect(existsAfterStop).toBe(false)
          } finally {
            // Belt and braces: reap the process if an assertion above failed
            // while it was still alive. stopServer copes with an already-exited
            // process, so this is a no-op on the happy path.
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Stop Command', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-004: should read PID from lock file and send SIGTERM on stop',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a valid lock file
        const configPath = await createTempConfigFile('name: test-stop-sigterm', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)
          expect(server.process.pid).toBeDefined()
          expect(server.process.pid).toBeGreaterThan(0)

          try {
            // WHEN: sovrium stop is executed
            const stopResult = await captureCliCommand('stop')

            // THEN: The CLI reads the PID from lock file and sends SIGTERM
            expect(stopResult.exitCode).toBe(0)
            expect(stopResult.stdout.toLowerCase()).toMatch(/stop|shutdown|terminated/)
          } finally {
            try {
              await server.cleanup()
            } catch {
              // Server may already be stopped
            }
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-005: should remove lock file after successful stop',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a lock file
        const configPath = await createTempConfigFile('name: test-stop-cleanup', 'yaml')

        try {
          await startCliWithConfigFile(configPath)
          const lockPath = join(lockDir, LOCK_FILE)

          // Verify lock exists
          expect(await fileExists(lockPath)).toBe(true)

          // WHEN: sovrium stop is executed and the server shuts down
          const stopResult = await captureCliCommand('stop')
          expect(stopResult.exitCode).toBe(0)

          // THEN: The lock file is removed
          expect(await fileExists(lockPath)).toBe(false)
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-006: should report error if no lock file found on stop',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: No lock file exists in the current directory
        const lockPath = join(lockDir, LOCK_FILE)
        await rm(lockPath, { force: true })

        // WHEN: sovrium stop is executed
        const { exitCode, stderr } = await captureCliCommand('stop')

        // THEN: CLI exits with code 1 and reports that no running server was found
        expect(exitCode).toBe(1)
        expect(stderr.toLowerCase()).toMatch(/no.*server|not.*running|lock.*not.*found/)
      }
    )

    test(
      'CLI-SERVER-018: should return from stop only after the server process has exited',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server whose PID we can observe directly
        const configPath = await createTempConfigFile('name: test-stop-waits-for-exit', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)
          const pid = server.process.pid
          expect(pid).toBeGreaterThan(0)

          try {
            // WHEN: sovrium stop reports success
            const stopResult = await captureCliCommand('stop')
            expect(stopResult.exitCode).toBe(0)

            // THEN: The server is genuinely gone — a successful `stop` means the
            // process has exited, not merely that a signal was delivered.
            // Anything else makes `stop` a lie that callers (deploy scripts,
            // `restart`, a following `start`) act on.
            const exited = await waitUntilProcessExited(pid as number)
            expect(exited, 'process still running after stop returned').toBe(true)
          } finally {
            try {
              await server.cleanup()
            } catch {
              // Server may already be stopped
            }
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Restart Command', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-007: should stop current server and start a new one on restart',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a valid lock file
        const configPath = await createTempConfigFile('name: test-restart', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)
          const originalPid = server.process.pid

          try {
            // WHEN: sovrium restart is executed
            const { exitCode, stdout } = await captureCliCommand('restart', [configPath])

            // THEN: The existing server is stopped and a new server is started
            expect(exitCode).toBe(0)
            expect(stdout.toLowerCase()).toMatch(/restart|started/)

            // New lock file should exist with a different PID
            const lockContent = await readLockFile(lockDir)
            expect(lockContent.pid).toBeDefined()
            expect(lockContent.pid).not.toBe(originalPid)
          } finally {
            try {
              await server.cleanup()
            } catch {
              /* May already be stopped by restart */
            }
            // The replacement `restart` started is detached and no fixture handle
            // reaches it; without this it outlived the run, holding its port.
            await stopRestartedServer(lockDir)
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-008: should use the same config file from lock file on restart',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running server started with app.yaml recorded in lock file
        const configPath = await createTempConfigFile('name: test-restart-config', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // Verify lock file records the config path
            const lockBefore = await readLockFile(lockDir)
            expect(lockBefore.configPath).toBeDefined()

            // WHEN: sovrium restart is executed without specifying a config file
            const restartResult = await captureCliCommand('restart')

            // THEN: The server restarts using the config path from the lock file
            expect(restartResult.exitCode).toBe(0)

            const lockAfter = await readLockFile(lockDir)
            expect(lockAfter.configPath).toBe(lockBefore.configPath)
          } finally {
            try {
              await server.cleanup()
            } catch {
              /* May already be stopped */
            }
            // The replacement `restart` started is detached and no fixture handle
            // reaches it; without this it outlived the run, holding its port.
            await stopRestartedServer(lockDir)
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-022: Restart works from any working directory, not only from a Sovrium source checkout',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running server, and an operator whose shell is in their project
        //        directory — which holds no Sovrium source tree. A restart that relied
        //        on a path inside a checkout of this repository would stop the old
        //        server and replace it with nothing.
        const configPath = await createTempConfigFile('name: test-restart-anywhere', 'yaml')
        const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-restart-cwd-'))

        try {
          const server = await startCliWithConfigFile(configPath, { port: 0 })
          const originalPid = server.process.pid

          try {
            // WHEN: sovrium restart runs from that directory
            const result = await captureCliCommand('restart', [configPath], { cwd: projectDir })

            // THEN: It reports success and a new server is actually answering
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
            const lock = await readLockFile(lockDir)
            expect(lock.pid).not.toBe(originalPid)
            expect(isProcessRunning(lock.pid as number)).toBe(true)
            const response = await fetchWithRetry(`http://localhost:${lock.port}/api/health`)
            expect(response.status).toBe(200)
          } finally {
            await stopRestartedServer(lockDir)
            await server.cleanup()
          }
        } finally {
          await rm(projectDir, { recursive: true, force: true })
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-023: Restart passes its own environment to the new server, so an explicit PORT is kept',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running server, and an operator whose proxy targets one fixed port.
        //        A restart that changed PORT would move the app off that port.
        const configPath = await createTempConfigFile('name: test-restart-port', 'yaml')
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-restart-data-'))

        try {
          // WHEN: sovrium restart runs with PORT set to the port the proxy expects
          //       (reserved again only when a sibling bound it first)
          const {
            port: fixedPort,
            value: { server, result },
          } = await onAFixedPort(async (port) => {
            const booted = await startCliWithConfigFile(configPath, { port: 0 })
            const env = { PORT: String(port), SOVRIUM_DATA_DIR: dataDir }
            const restart = await captureCliCommand('restart', [configPath], { env })
            const refusal =
              restart.exitCode === 0
                ? undefined
                : await busyPortRefusalOnRestart(configPath, port, env)
            if (refusal !== undefined) {
              await stopRestartedServer(lockDir)
              await booted.cleanup()
              throw new Error(refusal)
            }
            return { server: booted, result: restart }
          })

          try {
            // THEN: The restarted server binds exactly that port and answers on it
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
            const lock = await readLockFile(lockDir)
            expect(lock.port).toBe(fixedPort)
            const response = await fetchWithRetry(`http://localhost:${fixedPort}/api/health`)
            expect(response.status).toBe(200)
          } finally {
            await stopRestartedServer(lockDir)
            await server.cleanup()
          }
        } finally {
          await rm(dataDir, { recursive: true, force: true })
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Reload Command', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-009: should reload config without dropping active connections',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with active client connections
        const configPath = await createTempConfigFile('name: test-reload', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // Verify the server is responding
            const responseBefore = await fetch(`${server.url}/`)
            expect(responseBefore.status).toBe(200)

            // WHEN: sovrium reload is executed
            const { exitCode } = await captureCliCommand('reload')

            // THEN: The config is reloaded and the server is still responding
            expect(exitCode).toBe(0)

            const responseAfter = await fetch(`${server.url}/`)
            expect(responseAfter.status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-010: should update config hash in lock file after reload',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a lock file containing config hash A
        const configPath = await createTempConfigFile('name: test-reload-hash', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            const lockBefore = await readLockFile(lockDir)
            const hashBefore = lockBefore.configHash

            // WHEN: The config file is modified and sovrium reload is executed
            await writeFile(configPath, 'name: test-reload-hash-updated', 'utf-8')
            const { exitCode } = await captureCliCommand('reload')
            expect(exitCode).toBe(0)

            // THEN: The lock file is updated with the new config hash B
            const lockAfter = await readLockFile(lockDir)
            const hashAfter = lockAfter.configHash
            expect(hashAfter).toBeDefined()
            expect(hashAfter).not.toBe(hashBefore)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-011: should report error if new config is invalid on reload',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a valid config
        const configPath = await createTempConfigFile('name: test-reload-invalid', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: The config file is modified to be invalid and sovrium reload is executed
            await writeFile(configPath, 'name: ""', 'utf-8') // empty name is invalid

            const { exitCode, stderr } = await captureCliCommand('reload')

            // THEN: CLI reports the validation error and keeps the old config running
            expect(exitCode).toBe(1)
            expect(stderr.toLowerCase()).toMatch(/invalid|validation|error/)

            // Server should still be responding with original config
            const response = await fetch(`${server.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-024: should apply an edited automation on reload of a plain start and say the server restarted',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(120_000)
        // GIVEN: A server started WITHOUT --watch whose webhook automation answers
        //        `{ "v": "before" }` — the reproduction of GitHub issue #147
        const configPath = await createTempConfigFile(versionWebhookConfig('before'), 'yaml')

        try {
          const { value: server } = await onAFixedPort((port) =>
            startCliWithConfigFile(configPath, { port })
          )

          try {
            expect(await answerOfVersionWebhook(server.url)).toBe('before')

            // WHEN: The automation is edited to answer "after" and `sovrium reload` runs
            await writeFile(configPath, versionWebhookConfig('after'), 'utf-8')
            const reload = await captureCliCommand('reload', [], { timeout: 150_000 })

            // THEN: The command succeeds, and the automation runs its new
            //       definition on the same address as soon as it has returned —
            //       no polling for it
            expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)
            expect(
              await answerOfVersionWebhook(server.url),
              'the reload reported success while the automation kept its old definition'
            ).toBe('after')

            // AND: It says the server restarted — `automations` is a
            //      restart-class key, so it must not claim a seamless swap
            expect(reload.stdout).toMatch(/restarted/i)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-025: should swap an edited page text in place on reload of a plain start and say open connections were kept',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(90_000)
        // GIVEN: A server started WITHOUT --watch serving a page whose text is
        //        "Horaires d'été : 9h–18h"
        const configPath = await createTempConfigFile(openingHoursPage('9h–18h'), 'yaml')

        try {
          const { value: server } = await onAFixedPort((port) =>
            startCliWithConfigFile(configPath, { port })
          )

          try {
            const before = await (await fetch(`${server.url}/`)).text()
            expect(before).toContain('9h–18h')

            // WHEN: Only the page text changes and `sovrium reload` runs
            await writeFile(configPath, openingHoursPage('10h–19h'), 'utf-8')
            const reload = await captureCliCommand('reload', [], { timeout: 60_000 })

            // THEN: The command succeeds, and the page serves the new text the
            //       moment it returns
            expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)
            const after = await (await fetch(`${server.url}/`)).text()
            expect(
              after,
              'the reload reported success while the page kept serving the old text'
            ).toContain('10h–19h')

            // AND: It says the change was swapped in place, not by a restart
            expect(reload.stdout).toContain('in place')
            expect(reload.stdout).not.toMatch(/restarted/i)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-037: should say reloaded only once the files saved when reload was run are applied, not at the end of an earlier reload',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(120_000)
        // GIVEN: A server serving "9h–18h", still reloading for a save that says
        //        "10h–19h"
        const configPath = await createTempConfigFile(slowOpeningHours('9h–18h', 0), 'ts')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            expect(await (await fetch(`${server.url}/`)).text()).toContain('9h–18h')

            // WHEN: "11h–20h" is saved meanwhile and `sovrium reload` runs
            const { second, servedHours } = await reloadDuringAReload(
              configPath,
              server.url,
              slowOpeningHours('11h–20h', 2000)
            )

            // THEN: It says reloaded, and the page already serves what was saved
            //       when the command was run
            expect(second.exitCode, `${second.stdout}\n${second.stderr}`).toBe(0)
            expect(second.stdout).toContain('Configuration reloaded')
            expect(servedHours, 'the command answered for the save before it').toBe('11h–20h')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-038: should refuse and exit 1 when the files saved when reload was run are refused, though an earlier reload succeeded meanwhile',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(120_000)
        // GIVEN: A server serving "9h–18h", still reloading for a save that says
        //        "10h–19h", which it takes
        const configPath = await createTempConfigFile(slowOpeningHours('9h–18h', 0), 'ts')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: A config naming a component that does not exist is saved
            //       meanwhile and `sovrium reload` runs
            const { second, servedHours } = await reloadDuringAReload(
              configPath,
              server.url,
              slowOpeningHours('11h–20h', 2000, { component: 'horaires' })
            )

            // THEN: It says the config is refused and exits with an error
            expect(second.exitCode, `${second.stdout}\n${second.stderr}`).toBe(1)
            expect(second.stderr).toContain('Sovrium refused this configuration')
            expect(second.stdout).not.toContain('Configuration reloaded')

            // AND: The save the server took is the one still served
            expect(servedHours).toBe('10h–19h')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Stale Lock Detection', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-012: should detect stale lock when PID is no longer running',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A lock file exists but the PID in it is no longer running
        const fakePid = 999_999 // Very unlikely to be a real running process
        await writeFakeLockFile(lockDir, {
          pid: fakePid,
          port: 3999,
          configHash: 'stale-hash-abc123',
          configPath: '/tmp/nonexistent-config.yaml',
        })

        const configPath = await createTempConfigFile('name: test-stale-detect', 'yaml')

        try {
          // WHEN: sovrium start is executed
          // Use captureRuntimeOutput because captureCliCommand waits for the process
          // to exit, but the server starts successfully after cleaning the stale lock
          // and runs indefinitely, causing a 30s timeout.
          const { startupOutput } = await captureRuntimeOutput(configPath, async () => {}, {
            env: { SOVRIUM_LOCK_DIR: lockDir },
          })

          // THEN: The stale lock is detected and reported to the user
          expect(startupOutput.toLowerCase()).toMatch(/stale|orphan|not.*running|removing/)
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-013: should clean up stale lock and allow new server start',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A stale lock file with a non-running PID
        const fakePid = 999_998
        await writeFakeLockFile(lockDir, {
          pid: fakePid,
          port: 3998,
          configHash: 'stale-hash-def456',
          configPath: '/tmp/nonexistent-config.yaml',
        })

        const configPath = await createTempConfigFile('name: test-stale-cleanup', 'yaml')

        try {
          // WHEN: sovrium start is executed
          const server = await startCliWithConfigFile(configPath)

          try {
            // THEN: The stale lock is cleaned up and a new server starts successfully
            const response = await fetch(`${server.url}/`)
            expect(response.status).toBe(200)

            // New lock file has the actual PID
            const lockContent = await readLockFile(lockDir)
            expect(lockContent.pid).not.toBe(fakePid)
            expect(lockContent.pid).toBe(server.process.pid)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-026: should treat a lock whose process is alive but does not serve as stale and start',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a live process that serves nothing — a server that half-exited,
        // or an unrelated program that was handed the pid after a reboot. A Bun
        // process, so a check on the program's name cannot tell it apart.
        const bystander = spawn('bun', ['-e', 'setInterval(() => {}, 1 << 30)'], {
          stdio: 'ignore',
        })
        const bystanderPid = bystander.pid ?? 0
        const deadPort = await findFreePort()
        await writeFakeLockFile(lockDir, {
          pid: bystanderPid,
          port: deadPort,
          configHash: 'abandoned-0a1b2c',
          configPath: '/tmp/orders-desk/app.yaml',
        })
        const configPath = await createTempConfigFile('name: orders-desk', 'yaml')

        try {
          // The setup: the pid exists, its port refuses.
          expect(bystanderPid).toBeGreaterThan(0)
          expect(isProcessRunning(bystanderPid)).toBe(true)
          const refused = await fetch(`http://127.0.0.1:${String(deadPort)}/api/health`, {
            signal: AbortSignal.timeout(3000),
          }).then(
            () => false,
            () => true
          )
          expect(refused).toBe(true)

          // WHEN: sovrium start is executed
          const server = await startCliWithConfigFile(configPath)

          try {
            // THEN: the server starts and answers, instead of refusing as "already running"
            const response = await fetch(`${server.url}/`)
            expect(response.status).toBe(200)

            // THEN: the lock now names the new server
            const lockContent = await readLockFile(lockDir)
            expect(lockContent.pid).toBe(server.process.pid)

            // THEN: the process the stale lock named was left alone
            expect(isProcessRunning(bystanderPid)).toBe(true)
          } finally {
            await server.cleanup()
          }
        } finally {
          bystander.kill('SIGKILL')
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-027: should clear a lock whose process is alive but does not serve on stop, without signalling that process',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a lock naming a live process that serves nothing on its port
        const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
        const { bystander, pid, port } = await holdSilentLock(lockDir, configPath)

        try {
          expect(pid).toBeGreaterThan(0)
          expect(isProcessRunning(pid)).toBe(true)

          // WHEN: sovrium stop is executed
          const { exitCode, stdout, stderr } = await captureCliCommand('stop')
          const output = `${stdout}\n${stderr}`

          // THEN: it succeeds, as on any stale lock: no server is serving afterwards
          expect(exitCode, output).toBe(0)

          // THEN: it says plainly that no server was serving, naming the pid,
          // and never claims to have stopped one
          expect(output).toMatch(/not running|no server/i)
          expect(output).toContain(String(pid))
          expect(output).not.toMatch(/Server stopped\./)

          // THEN: the stale lock is gone
          expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)

          // THEN: the process the lock named was never signalled and is still alive
          expect(
            await bystanderUntouched(bystander, pid),
            `stop signalled PID ${String(pid)}, which served nothing on port ${String(port)}`
          ).toBe(true)
        } finally {
          bystander.kill('SIGKILL')
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-028: should start a new server on restart over a lock whose process is alive but does not serve, without signalling that process',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a lock naming a live process that serves nothing on its port
        const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
        const { bystander, pid, port } = await holdSilentLock(lockDir, configPath)

        try {
          expect(isProcessRunning(pid)).toBe(true)

          // WHEN: sovrium restart is executed with the config
          const { exitCode, stdout, stderr } = await captureCliCommand('restart', [configPath])

          // THEN: a new server is started and reported where it listens
          expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
          expect(stdout).toMatch(/restarted on/i)

          // THEN: the lock names the new server, and that server answers
          const lockContent = await readLockFile(lockDir)
          expect(lockContent.pid).not.toBe(pid)
          const response = await fetch(`http://localhost:${String(lockContent.port)}/`)
          expect(response.status).toBe(200)

          // THEN: the process the stale lock named was never signalled and is still alive
          expect(
            await bystanderUntouched(bystander, pid),
            `restart signalled PID ${String(pid)}, which served nothing on port ${String(port)}`
          ).toBe(true)
        } finally {
          await stopRestartedServer(lockDir)
          bystander.kill('SIGKILL')
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-029: should refuse reload over a lock whose process is alive but does not serve, clear the lock and not signal that process',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a lock naming a live process that serves nothing, and a config
        // that would reload cleanly if a server were serving it
        const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
        const { bystander, pid, port } = await holdSilentLock(lockDir, configPath)

        try {
          expect(isProcessRunning(pid)).toBe(true)

          // WHEN: sovrium reload is executed
          const { exitCode, stdout, stderr } = await captureCliCommand('reload')
          const output = `${stdout}\n${stderr}`

          // THEN: it fails, because no server applied anything
          expect(exitCode, output).toBe(1)

          // THEN: it says plainly that no server was serving, naming the pid
          expect(output).toMatch(/not running|no server/i)
          expect(output).toContain(String(pid))

          // THEN: the stale lock is gone, so the next start does not trip on it
          expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)

          // THEN: the process the lock named was never signalled and is still alive
          expect(
            await bystanderUntouched(bystander, pid),
            `reload signalled PID ${String(pid)}, which served nothing on port ${String(port)}`
          ).toBe(true)
        } finally {
          bystander.kill('SIGKILL')
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-030: should stop a server bound to one specific network address',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        const address = await reachableNetworkAddress()
        test.skip(
          address === undefined,
          'this machine reports no non-internal IPv4 address this process can reach'
        )
        if (address === undefined) return

        // GIVEN: a server bound to the machine's own network address only, the
        // way an operator exposes it on the office LAN with SOVRIUM_BIND_HOST
        const configPath = await createTempConfigFile('name: atelier-planning', 'yaml')

        try {
          const server = await startOnOneAddress(configPath, address)

          try {
            // The setup: it answers on that address, and its lock names it.
            expect((await fetch(`${server.url}/`)).status).toBe(200)
            expect((await readLockFile(lockDir)).pid).toBe(server.process.pid)
            const serverPid = server.process.pid ?? 0

            // WHEN: sovrium stop is executed
            const { exitCode, stdout, stderr } = await captureCliCommand('stop')
            const output = `${stdout}\n${stderr}`

            // THEN: it says it stopped the server, never that no server was serving
            expect(exitCode, output).toBe(0)
            expect(output, 'stop read a serving server as silent').toContain('Server stopped.')
            expect(output).not.toMatch(/no server was serving/i)

            // THEN: the server really exited, so no process is left serving without a lock
            expect(
              await waitUntilProcessExited(serverPid, 5000),
              `stop removed the lock but left PID ${String(serverPid)} serving on ${address}`
            ).toBe(true)

            // THEN: the lock is gone with it
            expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
          } finally {
            await server.cleanup().catch(() => {})
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-031: should refuse a second start while a server bound to one specific network address is serving',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        const address = await reachableNetworkAddress()
        test.skip(
          address === undefined,
          'this machine reports no non-internal IPv4 address this process can reach'
        )
        if (address === undefined) return

        // GIVEN: a server bound to the machine's network address only, on a
        // port the system chose, so a second start is free to pick another one
        const configPath = await createTempConfigFile('name: atelier-planning', 'yaml')
        const secondDataDir = await mkdtemp(join(tmpdir(), 'sovrium-second-start-'))

        try {
          const server = await startOnOneAddress(configPath, address)
          const serverPid = server.process.pid ?? 0

          try {
            expect((await fetch(`${server.url}/`)).status).toBe(200)

            // WHEN: sovrium start runs again with the same config and lock directory
            const second = await captureCliCommand('start', [configPath], {
              env: {
                ...oneAddressEnv(address),
                PORT: '0',
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: secondDataDir,
              },
              timeout: 20_000,
            })
            const output = `${second.stdout}\n${second.stderr}`

            // THEN: it refuses as already running and names the serving PID,
            // instead of calling the lock stale and booting a second instance
            expect(second.exitCode, output).toBe(1)
            expect(output).toMatch(/already running/i)
            expect(output).toContain(String(serverPid))
            expect(output).not.toMatch(/Removing stale lock file/)

            // THEN: the lock still names the first server, which still answers
            expect((await readLockFile(lockDir)).pid).toBe(serverPid)
            expect((await fetch(`${server.url}/`)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(secondDataDir, { recursive: true, force: true }).catch(() => {})
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-032: should reload a server bound to one specific network address',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(90_000)
        const address = await reachableNetworkAddress()
        test.skip(
          address === undefined,
          'this machine reports no non-internal IPv4 address this process can reach'
        )
        if (address === undefined) return

        // GIVEN: a bakery page served from the machine's network address only
        const configPath = await createTempConfigFile(openingHoursPage('9h–18h'), 'yaml')

        try {
          const server = await startOnOneAddress(configPath, address)
          const serverPid = server.process.pid ?? 0

          try {
            expect(await (await fetch(`${server.url}/`)).text()).toContain('9h–18h')

            // WHEN: the opening hours change and sovrium reload runs
            await writeFile(configPath, openingHoursPage('10h–19h'), 'utf-8')
            const reload = await captureCliCommand('reload', [], { timeout: 60_000 })
            const output = `${reload.stdout}\n${reload.stderr}`

            // THEN: the reload succeeds instead of calling the server silent
            expect(reload.exitCode, output).toBe(0)
            expect(output).not.toMatch(/no server was serving/i)

            // THEN: the lock still names the server, and the page serves the new hours
            expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(true)
            expect((await readLockFile(lockDir)).pid).toBe(serverPid)
            expect(await (await fetchWithRetry(`${server.url}/`)).text()).toContain('10h–19h')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Config Header', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-014: should include X-Sovrium-Config header with config hash',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server
        const configPath = await createTempConfigFile('name: test-config-header', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: An HTTP request is made to any endpoint
            const response = await fetch(`${server.url}/`)

            // THEN: The response includes X-Sovrium-Config header containing the config hash
            const configHeader = response.headers.get('x-sovrium-config')
            expect(configHeader).toBeDefined()
            expect(configHeader).not.toBeNull()
            expect(configHeader!.length).toBeGreaterThan(0)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-015: should update X-Sovrium-Config header after config reload',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with config hash A in response headers
        const configPath = await createTempConfigFile('name: test-header-reload', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            const responseBefore = await fetch(`${server.url}/`)
            const hashBefore = responseBefore.headers.get('x-sovrium-config')
            expect(hashBefore).toBeDefined()

            // WHEN: The config is modified and reloaded
            await writeFile(configPath, 'name: test-header-reload-updated', 'utf-8')
            const { exitCode } = await captureCliCommand('reload')
            expect(exitCode).toBe(0)

            // THEN: Subsequent responses include updated X-Sovrium-Config header with hash B
            // Poll until the config hash changes (reload may be async)
            const hashAfter = await pollForHeaderChange(server.url, hashBefore!, 5000)
            expect(hashAfter).not.toBe(hashBefore)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  test.describe('Multiple Instance Prevention', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-016: should refuse to start if active lock file exists',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a valid lock file
        const configPath = await createTempConfigFile('name: test-refuse-start', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: sovrium start is executed again in the same directory
            const { exitCode, stderr } = await captureCliCommand('start', [configPath])

            // THEN: CLI exits with code 1 and reports that a server is already running
            expect(exitCode).toBe(1)
            expect(stderr.toLowerCase()).toMatch(/already.*running|server.*active|lock.*exists/)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )

    test(
      'CLI-SERVER-017: should include PID and port in error when server already running',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A running sovrium server with a valid lock file
        const configPath = await createTempConfigFile('name: test-error-details', 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            // WHEN: sovrium start is executed again in the same directory
            const { exitCode, stderr } = await captureCliCommand('start', [configPath])

            // THEN: The error message includes the PID and port of the running instance
            expect(exitCode).toBe(1)
            expect(stderr).toContain(String(server.port))
            expect(stderr).toContain(String(server.process.pid))
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await removeLockFile(lockDir)
        }
      }
    )
  })

  // ============================================================================
  // ─── Stopping a supervised sidecar (ADR-036 D3) ───────────────────────────
  //
  // Every stop above starts with a POSIX signal, and Windows has no SIGTERM — so
  // the desktop shell supervising this binary has no portable way to ask it to
  // stop. Closing the child's stdin is the portable equivalent, and it is OPT-IN
  // because a server is routinely launched with stdin already closed (nohup,
  // systemd, a CI step, `sovrium start &`). Under those, exiting on EOF
  // unconditionally would kill the server the instant it booted, which
  // CLI-SERVER-020 rules out.

  test.describe('Shutdown on stdin close', () => {
    test.describe.configure({ mode: 'serial' })

    test(
      'CLI-SERVER-019: SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1 stops cleanly on EOF and exits 0',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        await withLockDir(async ({ lockDir, env }) => {
          // GIVEN: a server booted with the opt-in variable set, serving and
          //        holding its lock file
          const configPath = await createTempConfigFile('name: stdin-close-stop', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir,
              env: { ...env, SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE: '1' },
            })
            const lockPath = join(lockDir, LOCK_FILE)
            try {
              expect(await fileExists(lockPath)).toBe(true)

              // WHEN: the supervisor closes the child's stdin and sends nothing
              //       else — no signal, no `sovrium stop`
              server.process.stdin?.end()

              // THEN: the server runs the ordinary graceful stop. Exit 0 is the
              // code the signal path already produces, and the lock file going
              // with it is what proves the SHARED stop ran rather than a bare
              // exit: a process that merely called process.exit() on EOF would
              // satisfy the exit code and leave the lock behind for the next
              // start to report as a stale instance.
              const exit = await awaitExitWithoutSignal(server.process, 8000)
              expect(exit.exitCode).toBe(0)
              expect(await fileExists(lockPath)).toBe(false)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      }
    )

    test(
      'CLI-SERVER-020: without the variable, closing stdin leaves the server serving',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        await withLockDir(async ({ lockDir, env }) => {
          // GIVEN: a server booted WITHOUT the variable — the shape every
          //        existing deployment has.
          //
          //        This is the CONTROL for CLI-SERVER-019.
          const configPath = await createTempConfigFile('name: stdin-close-control', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              // WHEN: its stdin is closed
              server.process.stdin?.end()

              // THEN: it is still alive and still answering after a window many
              // times what the stop path needs. This control is what gives
              // CLI-SERVER-019 its meaning: an implementation that exited on EOF
              // whatever the environment said would pass that criterion and
              // break every nohup, systemd and CI invocation in existence.
              const exit = await awaitExitWithoutSignal(server.process, 3000)
              expect(exit.exitCode).toBeNull()
              const response = await fetchWithRetry(server.url)
              expect(response.status).toBeLessThan(500)
              expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(true)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      }
    )

    test(
      'CLI-SERVER-021: the variable adds a stop trigger without changing SIGTERM',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        await withLockDir(async ({ lockDir, env }) => {
          // GIVEN: a server booted WITH the variable set.
          //
          //        This is the control on the signal path.
          const configPath = await createTempConfigFile('name: stdin-close-signal', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir,
              env: { ...env, SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE: '1' },
            })
            const lockPath = join(lockDir, LOCK_FILE)
            try {
              // WHEN: it is stopped the ordinary way, by SIGTERM, with stdin
              //       left open throughout
              const { exitCode } = await awaitGracefulExit(server.process, { timeoutMs: 5000 })

              // THEN: the signal path is untouched — same exit code, same lock
              // removal. An EOF trigger installed as a REPLACEMENT rather than
              // an addition, or one arming a second stop that raced the first,
              // shows up here as a non-zero exit.
              expect(exitCode).toBe(0)
              expect(await fileExists(lockPath)).toBe(false)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      }
    )
  })

  // ==========================================================================
  // Heap snapshot of a running server (CLI-SERVER-033 to -036)
  //
  // The command is always run from an empty directory of its own, with the
  // server's lock dir and NOT its data dir: the snapshot must land in the
  // server's data directory, and the command must write nothing where it runs.
  // The refusal is driven by `--memory-limit`, a limit below what the server
  // already uses, so it refuses the same way on macOS and Linux with no real
  // cgroup limit.
  // ==========================================================================
  test.describe('Heap Snapshot Command', () => {
    test.describe.configure({ mode: 'serial' })

    let lockDir: string
    let elsewhere: string

    test.beforeAll(async () => {
      lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
      process.env.SOVRIUM_LOCK_DIR = lockDir
    })

    test.beforeEach(async () => {
      elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-heap-cwd-'))
    })

    test.afterEach(async () => {
      await rm(elsewhere, { recursive: true, force: true }).catch(() => {})
      await removeLockFile(lockDir)
    })

    test.afterAll(async () => {
      delete process.env.SOVRIUM_LOCK_DIR
      await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    })

    test(
      'CLI-SERVER-033: heap-snapshot makes the running server write a private V8 snapshot in its data directory, and SIGUSR2 writes another',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: the atelier's books, served by a running server
        const configPath = await createTempConfigFile(HEAP_BOOKS_CONFIG, 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            const pid = (await readLockFile(lockDir)).pid as number
            expect((await fetch(`${server.url}/`)).status).toBe(200)

            // WHEN: the operator runs `sovrium heap-snapshot` from another
            //       directory, while a request reaches the server
            const [run, answeredMeanwhile] = await Promise.all([
              captureCliCommand('heap-snapshot', [], { cwd: elsewhere, timeout: 150_000 }),
              (async () => {
                await new Promise((resolve) => setTimeout(resolve, 100))
                return (await fetchWithRetry(`${server.url}/api/health`)).status
              })(),
            ])

            // THEN: the command succeeds
            expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)

            // AND: exactly one snapshot sits in the server's data directory,
            //      and the command printed its path
            const snapshots = await heapSnapshotsIn(server.dataDir)
            expect(snapshots).toHaveLength(1)
            const [snapshot] = snapshots as [string]
            expect(snapshot).toMatch(/\.heapsnapshot$/)
            expect(run.stdout).toContain(snapshot)

            // AND: only its owner can read it, or list the directory
            expect((await stat(snapshot)).mode & 0o777).toBe(0o600)
            expect((await stat(heapSnapshotDir(server.dataDir))).mode & 0o777).toBe(0o700)

            // AND: it is a V8 heap snapshot, the format a browser's developer tools open
            await expectV8HeapSnapshot(snapshot)

            // AND: the command wrote nothing where it ran
            expect(await readdir(elsewhere)).toEqual([])

            // AND: the same process is still the server, and it answers
            expect(answeredMeanwhile).toBe(200)
            expect((await readLockFile(lockDir)).pid).toBe(pid)
            expect(isProcessRunning(pid)).toBe(true)
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)

            // WHEN: the supervisor sends the documented signal itself
            //       (`systemctl kill -s USR2 sovrium`)
            process.kill(pid, 'SIGUSR2')

            // THEN: a second snapshot appears beside the first, as readable
            const both = await waitForHeapSnapshots(server.dataDir, 2, 120_000)
            const signalled = both.find((path) => path !== snapshot) as string
            expect((await stat(signalled)).mode & 0o777).toBe(0o600)
            await expectV8HeapSnapshot(signalled)

            // AND: the server is still the same process, answering
            expect((await readLockFile(lockDir)).pid).toBe(pid)
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-SERVER-034: heap-snapshot writes nothing when the memory left is smaller than the heap, says both and names --force',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(120_000)
        // GIVEN: a running server, and an operator who knows its supervisor
        //        allows it 32 MB, less than it already holds
        const configPath = await createTempConfigFile(HEAP_BOOKS_CONFIG, 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            const pid = (await readLockFile(lockDir)).pid as number

            // WHEN: she asks for a snapshot under that limit
            const run = await captureCliCommand('heap-snapshot', ['--memory-limit', '32M'], {
              cwd: elsewhere,
              timeout: 90_000,
            })
            const output = `${run.stdout}\n${run.stderr}`

            // THEN: the command refuses, as the heap-snapshot command and not as
            //       an unknown one
            expect(output).not.toMatch(/unknown command/i)
            expect(run.exitCode, output).toBe(1)

            // AND: it says how much the heap holds and how much memory is left,
            //      and how to take it anyway
            expect(output).toMatch(/heap/i)
            expect((output.match(SIZE_FIGURE) ?? []).length, output).toBeGreaterThanOrEqual(2)
            expect(output).toContain('--force')

            // AND: nothing was written, in the data directory or where it ran
            expect(await filesIn(heapSnapshotDir(server.dataDir))).toEqual([])
            expect(await readdir(elsewhere)).toEqual([])

            // AND: the server is untouched and answers
            expect((await readLockFile(lockDir)).pid).toBe(pid)
            expect(isProcessRunning(pid)).toBe(true)
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-SERVER-035: heap-snapshot --force writes the snapshot even when the memory left is smaller than the heap',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: the same short limit of 32 MB, which refuses a plain request
        const configPath = await createTempConfigFile(HEAP_BOOKS_CONFIG, 'yaml')

        try {
          const server = await startCliWithConfigFile(configPath)

          try {
            const pid = (await readLockFile(lockDir)).pid as number

            // WHEN: the operator forces it
            const run = await captureCliCommand(
              'heap-snapshot',
              ['--memory-limit', '32M', '--force'],
              { cwd: elsewhere, timeout: 150_000 }
            )

            // THEN: the snapshot is written, private, and in the V8 format
            expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
            const snapshots = await heapSnapshotsIn(server.dataDir)
            expect(snapshots).toHaveLength(1)
            const [snapshot] = snapshots as [string]
            expect(run.stdout).toContain(snapshot)
            expect((await stat(snapshot)).mode & 0o777).toBe(0o600)
            await expectV8HeapSnapshot(snapshot)

            // AND: the server is the same process, answering
            expect((await readLockFile(lockDir)).pid).toBe(pid)
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-SERVER-036: heap-snapshot with no server running says so, exits 1 and writes nothing',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: no server, and no lock file
        await removeLockFile(lockDir)

        // WHEN: the operator asks for a snapshot
        const run = await captureCliCommand('heap-snapshot', [], { cwd: elsewhere })
        const output = `${run.stdout}\n${run.stderr}`

        // THEN: the command, which exists, says no server is running
        expect(output).not.toMatch(/unknown command/i)
        expect(output).toMatch(/no (sovrium )?server (is )?running|not running/i)
        expect(run.exitCode).toBe(1)

        // AND: it wrote nothing where it ran
        expect(await readdir(elsewhere)).toEqual([])
      }
    )
  })

  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying the full server
  // lifecycle workflow end to end. Covers: lock file on start, stop, restart, reload,
  // stale lock detection, config header, multiple instance prevention, and the heap
  // snapshot of a running server.
  //
  // Lifecycle steps spawn and kill real processes and write lock files, so the
  // steps run strictly sequentially; each step uses its own temporary lock
  // directory (via SOVRIUM_LOCK_DIR) with its own cleanup, and no two steps bind
  // the same port (each spawned server picks an ephemeral port).
  // ============================================================================
  test(
    'CLI-SERVER-MANAGEMENT-REGRESSION: user can complete full server lifecycle workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // Its reloads and restarts wait on real servers: about 80 s on a fast machine.
      test.setTimeout(300_000)

      await test.step('CLI-SERVER-001: should create lock file on server start with PID', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-server-lock', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const lockPath = join(lockDir, LOCK_FILE)
              expect(await fileExists(lockPath)).toBe(true)
              const lockContent = await readLockFile(lockDir)
              expect(lockContent.pid).toBeGreaterThan(0)
              expect(lockContent.port).toBe(server.port)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-002: should include config hash in lock file', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-config-hash', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const lockContent = await readLockFile(lockDir)
              expect(lockContent.configHash).toBeDefined()
              expect(typeof lockContent.configHash).toBe('string')
              expect((lockContent.configHash as string).length).toBeGreaterThan(0)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-003: should exit and remove lock file on graceful shutdown', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-graceful-shutdown', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            const lockPath = join(lockDir, LOCK_FILE)
            try {
              expect(await fileExists(lockPath)).toBe(true)
              const { exitCode } = await awaitGracefulExit(server.process, { timeoutMs: 2000 })
              expect(exitCode).toBe(0)
              expect(await fileExists(lockPath)).toBe(false)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-004: should read PID from lock file and send SIGTERM on stop', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-stop-sigterm', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            expect(server.process.pid).toBeDefined()
            try {
              const stopResult = await captureCliCommand('stop', [], {
                env,
              })
              expect(stopResult.exitCode).toBe(0)
              expect(stopResult.stdout.toLowerCase()).toMatch(/stop|shutdown|terminated/)
            } finally {
              try {
                await server.cleanup()
              } catch {
                /* may already be stopped */
              }
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-005: should remove lock file after successful stop', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-stop-cleanup', 'yaml')
          try {
            await startCliWithConfigFile(configPath, { lockDir, env })
            const lockPath = join(lockDir, LOCK_FILE)
            expect(await fileExists(lockPath)).toBe(true)
            const stopResult = await captureCliCommand('stop', [], {
              env,
            })
            expect(stopResult.exitCode).toBe(0)
            expect(await fileExists(lockPath)).toBe(false)
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-006: should report error if no lock file found on stop', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const lockPath = join(lockDir, LOCK_FILE)
          await rm(lockPath, { force: true })
          const { exitCode, stderr } = await captureCliCommand('stop', [], {
            env,
          })
          expect(exitCode).toBe(1)
          expect(stderr.toLowerCase()).toMatch(/no.*server|not.*running|lock.*not.*found/)
        })
      })

      await test.step('CLI-SERVER-018: should return from stop only after the server process has exited', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-stop-waits-for-exit', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            const pid = server.process.pid
            expect(pid).toBeGreaterThan(0)
            try {
              const stopResult = await captureCliCommand('stop', [], { env })
              expect(stopResult.exitCode).toBe(0)
              const exited = await waitUntilProcessExited(pid as number)
              expect(exited, 'process still running after stop returned').toBe(true)
            } finally {
              try {
                await server.cleanup()
              } catch {
                /* may already be stopped */
              }
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-007: should stop current server and start a new one on restart', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-restart', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            const originalPid = server.process.pid
            try {
              const { exitCode, stdout } = await captureCliCommand('restart', [configPath], {
                env,
              })
              expect(exitCode).toBe(0)
              expect(stdout.toLowerCase()).toMatch(/restart|started/)
              const lockContent = await readLockFile(lockDir)
              expect(lockContent.pid).toBeDefined()
              expect(lockContent.pid).not.toBe(originalPid)
            } finally {
              try {
                await server.cleanup()
              } catch {
                /* may already be stopped by restart */
              }
              // The replacement `restart` started is detached and no fixture handle
              // reaches it; without this it outlived the run, holding its port.
              await stopRestartedServer(lockDir)
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-008: should use the same config file from lock file on restart', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-restart-config', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const lockBefore = await readLockFile(lockDir)
              expect(lockBefore.configPath).toBeDefined()
              const restartResult = await captureCliCommand('restart', [], {
                env,
              })
              expect(restartResult.exitCode).toBe(0)
              const lockAfter = await readLockFile(lockDir)
              expect(lockAfter.configPath).toBe(lockBefore.configPath)
            } finally {
              try {
                await server.cleanup()
              } catch {
                /* may already be stopped */
              }
              // The replacement `restart` started is detached and no fixture handle
              // reaches it; without this it outlived the run, holding its port.
              await stopRestartedServer(lockDir)
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-009: should reload config without dropping active connections', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-reload', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const responseBefore = await fetch(`${server.url}/`)
              expect(responseBefore.status).toBe(200)
              const { exitCode } = await captureCliCommand('reload', [], {
                env,
              })
              expect(exitCode).toBe(0)
              // Reload restarts the HTTP listener; retry briefly to avoid
              // racing the rebind window (ECONNRESET on first fetch).
              const responseAfter = await fetchWithRetry(`${server.url}/`)
              expect(responseAfter.status).toBe(200)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-010: should update config hash in lock file after reload', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-reload-hash', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const lockBefore = await readLockFile(lockDir)
              const hashBefore = lockBefore.configHash
              await writeFile(configPath, 'name: test-reload-hash-updated', 'utf-8')
              const { exitCode } = await captureCliCommand('reload', [], {
                env,
              })
              expect(exitCode).toBe(0)
              const lockAfter = await readLockFile(lockDir)
              expect(lockAfter.configHash).toBeDefined()
              expect(lockAfter.configHash).not.toBe(hashBefore)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-011: should report error if new config is invalid on reload', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-reload-invalid', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              await writeFile(configPath, 'name: ""', 'utf-8')
              const { exitCode, stderr } = await captureCliCommand('reload', [], {
                env,
              })
              expect(exitCode).toBe(1)
              expect(stderr.toLowerCase()).toMatch(/invalid|validation|error/)
              const response = await fetch(`${server.url}/`)
              expect(response.status).toBe(200)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-012: should detect stale lock when PID is no longer running', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          await writeFakeLockFile(lockDir, {
            pid: 999_999,
            port: 3999,
            configHash: 'stale-hash-abc123',
            configPath: '/tmp/nonexistent-config.yaml',
          })
          const configPath = await createTempConfigFile('name: test-stale-detect', 'yaml')
          try {
            // Use captureRuntimeOutput because the server starts successfully after
            // cleaning the stale lock and runs indefinitely (captureCliCommand would timeout).
            const { startupOutput } = await captureRuntimeOutput(configPath, async () => {}, {
              env,
            })
            expect(startupOutput.toLowerCase()).toMatch(/stale|orphan|not.*running|removing/)
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-013: should clean up stale lock and allow new server start', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          await writeFakeLockFile(lockDir, {
            pid: 999_998,
            port: 3998,
            configHash: 'stale-hash-def456',
            configPath: '/tmp/nonexistent-config.yaml',
          })
          const configPath = await createTempConfigFile('name: test-stale-cleanup', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const response = await fetch(`${server.url}/`)
              expect(response.status).toBe(200)
              const lockContent = await readLockFile(lockDir)
              expect(lockContent.pid).not.toBe(999_998)
              expect(lockContent.pid).toBe(server.process.pid)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-026: a lock whose process is alive but does not serve is stale', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const bystander = spawn('bun', ['-e', 'setInterval(() => {}, 1 << 30)'], {
            stdio: 'ignore',
          })
          const bystanderPid = bystander.pid ?? 0
          const deadPort = await findFreePort()
          await writeFakeLockFile(lockDir, {
            pid: bystanderPid,
            port: deadPort,
            configHash: 'abandoned-0a1b2c',
            configPath: '/tmp/orders-desk/app.yaml',
          })
          const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
          try {
            expect(bystanderPid).toBeGreaterThan(0)
            expect(isProcessRunning(bystanderPid)).toBe(true)
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              expect((await fetch(`${server.url}/`)).status).toBe(200)
              expect((await readLockFile(lockDir)).pid).toBe(server.process.pid)
              expect(isProcessRunning(bystanderPid)).toBe(true)
            } finally {
              await server.cleanup()
            }
          } finally {
            bystander.kill('SIGKILL')
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-027: stop clears a lock whose process does not serve, without signalling it', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
          const { bystander, pid } = await holdSilentLock(lockDir, configPath)
          try {
            const { exitCode, stdout, stderr } = await captureCliCommand('stop', [], { env })
            const output = `${stdout}\n${stderr}`
            expect(exitCode, output).toBe(0)
            expect(output).toMatch(/not running|no server/i)
            expect(output).toContain(String(pid))
            expect(output).not.toMatch(/Server stopped\./)
            expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
            expect(await bystanderUntouched(bystander, pid)).toBe(true)
          } finally {
            bystander.kill('SIGKILL')
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-028: restart over a lock whose process does not serve starts a new server, without signalling it', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
          const { bystander, pid } = await holdSilentLock(lockDir, configPath)
          try {
            const { exitCode, stdout, stderr } = await captureCliCommand('restart', [configPath], {
              env,
            })
            expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
            expect(stdout).toMatch(/restarted on/i)
            const lockContent = await readLockFile(lockDir)
            expect(lockContent.pid).not.toBe(pid)
            const response = await fetch(`http://localhost:${String(lockContent.port)}/`)
            expect(response.status).toBe(200)
            expect(await bystanderUntouched(bystander, pid)).toBe(true)
          } finally {
            await stopRestartedServer(lockDir)
            bystander.kill('SIGKILL')
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-029: reload over a lock whose process does not serve refuses, clears the lock, signals nothing', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: orders-desk', 'yaml')
          const { bystander, pid } = await holdSilentLock(lockDir, configPath)
          try {
            const { exitCode, stdout, stderr } = await captureCliCommand('reload', [], { env })
            const output = `${stdout}\n${stderr}`
            expect(exitCode, output).toBe(1)
            expect(output).toMatch(/not running|no server/i)
            expect(output).toContain(String(pid))
            expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
            expect(await bystanderUntouched(bystander, pid)).toBe(true)
          } finally {
            bystander.kill('SIGKILL')
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-030: should stop a server bound to one specific network address', async () => {
        // A machine with no non-internal IPv4 address it can reach has no subject; the @spec skips there.
        const address = await reachableNetworkAddress()
        if (address === undefined) return
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: atelier-planning', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir,
              hostname: address,
              env: { ...env, ...oneAddressEnv(address) },
            })
            try {
              expect((await fetch(`${server.url}/`)).status).toBe(200)
              const serverPid = server.process.pid ?? 0
              expect((await readLockFile(lockDir)).pid).toBe(serverPid)
              const { exitCode, stdout, stderr } = await captureCliCommand('stop', [], { env })
              const output = `${stdout}\n${stderr}`
              expect(exitCode, output).toBe(0)
              expect(output).toContain('Server stopped.')
              expect(output).not.toMatch(/no server was serving/i)
              expect(await waitUntilProcessExited(serverPid, 5000)).toBe(true)
              expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
            } finally {
              await server.cleanup().catch(() => {})
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-031: should refuse a second start while a server bound to one specific network address is serving', async () => {
        const address = await reachableNetworkAddress()
        if (address === undefined) return
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: atelier-planning', 'yaml')
          const secondDataDir = await mkdtemp(join(lockDir, 'second-start-'))
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir,
              hostname: address,
              env: { ...env, ...oneAddressEnv(address) },
            })
            const serverPid = server.process.pid ?? 0
            try {
              expect((await fetch(`${server.url}/`)).status).toBe(200)
              const second = await captureCliCommand('start', [configPath], {
                env: {
                  ...env,
                  ...oneAddressEnv(address),
                  SOVRIUM_DATA_DIR: secondDataDir,
                  DATABASE_URL: `file:${join(secondDataDir, 'database.db')}`,
                },
                timeout: 20_000,
              })
              const output = `${second.stdout}\n${second.stderr}`
              expect(second.exitCode, output).toBe(1)
              expect(output).toMatch(/already running/i)
              expect(output).toContain(String(serverPid))
              expect(output).not.toMatch(/Removing stale lock file/)
              expect((await readLockFile(lockDir)).pid).toBe(serverPid)
              expect((await fetch(`${server.url}/`)).status).toBe(200)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-032: should reload a server bound to one specific network address', async () => {
        const address = await reachableNetworkAddress()
        if (address === undefined) return
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile(openingHoursPage('9h–18h'), 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir,
              hostname: address,
              env: { ...env, ...oneAddressEnv(address) },
            })
            const serverPid = server.process.pid ?? 0
            try {
              expect(await (await fetch(`${server.url}/`)).text()).toContain('9h–18h')
              await writeFile(configPath, openingHoursPage('10h–19h'), 'utf-8')
              const reload = await captureCliCommand('reload', [], { env, timeout: 60_000 })
              const output = `${reload.stdout}\n${reload.stderr}`
              expect(reload.exitCode, output).toBe(0)
              expect(output).not.toMatch(/no server was serving/i)
              expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(true)
              expect((await readLockFile(lockDir)).pid).toBe(serverPid)
              expect(await (await fetchWithRetry(`${server.url}/`)).text()).toContain('10h–19h')
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-014: should include X-Sovrium-Config header with config hash', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-config-header', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const response = await fetch(`${server.url}/`)
              const configHeader = response.headers.get('x-sovrium-config')
              expect(configHeader).toBeDefined()
              expect(configHeader).not.toBeNull()
              expect(configHeader!.length).toBeGreaterThan(0)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-015: should update X-Sovrium-Config header after config reload', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-header-reload', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const responseBefore = await fetch(`${server.url}/`)
              const hashBefore = responseBefore.headers.get('x-sovrium-config')
              expect(hashBefore).toBeDefined()
              await writeFile(configPath, 'name: test-header-reload-updated', 'utf-8')
              const { exitCode } = await captureCliCommand('reload', [], {
                env,
              })
              expect(exitCode).toBe(0)
              // Poll until the config hash changes (reload may be async)
              const hashAfter = await pollForHeaderChange(server.url, hashBefore!, 5000)
              expect(hashAfter).not.toBe(hashBefore)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-016: should refuse to start if active lock file exists', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-refuse-start', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const { exitCode, stderr } = await captureCliCommand('start', [configPath], {
                env,
              })
              expect(exitCode).toBe(1)
              expect(stderr.toLowerCase()).toMatch(/already.*running|server.*active|lock.*exists/)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      await test.step('CLI-SERVER-017: should include PID and port in error when server already running', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile('name: test-error-details', 'yaml')
          try {
            const server = await startCliWithConfigFile(configPath, { lockDir, env })
            try {
              const { exitCode, stderr } = await captureCliCommand('start', [configPath], {
                env,
              })
              expect(exitCode).toBe(1)
              expect(stderr).toContain(String(server.port))
              expect(stderr).toContain(String(server.process.pid))
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeLockFile(lockDir)
          }
        })
      })

      {
        await test.step('CLI-SERVER-MANAGEMENT-REGRESSION-2: a supervised sidecar stops on EOF only when it was asked to — CLI-SERVER-019: EOF stops the server and removes the lock', async () => {
          await withLockDir(async ({ lockDir, env }) => {
            const configPath = await createTempConfigFile('name: reg-stdin-stop', 'yaml')
            try {
              const server = await startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE: '1' },
              })
              try {
                server.process.stdin?.end()
                const exit = await awaitExitWithoutSignal(server.process, 8000)
                expect(exit.exitCode).toBe(0)
                expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
              } finally {
                await server.cleanup()
              }
            } finally {
              await cleanupTempConfigFile(configPath)
              await removeLockFile(lockDir)
            }
          })
        })

        await test.step('CLI-SERVER-020: without the variable, EOF changes nothing', async () => {
          await withLockDir(async ({ lockDir, env }) => {
            const configPath = await createTempConfigFile('name: reg-stdin-control', 'yaml')
            try {
              const server = await startCliWithConfigFile(configPath, { lockDir, env })
              try {
                server.process.stdin?.end()
                const exit = await awaitExitWithoutSignal(server.process, 3000)
                expect(exit.exitCode).toBeNull()
                expect((await fetchWithRetry(server.url)).status).toBeLessThan(500)
              } finally {
                await server.cleanup()
              }
            } finally {
              await cleanupTempConfigFile(configPath)
              await removeLockFile(lockDir)
            }
          })
        })

        await test.step('CLI-SERVER-021: SIGTERM still stops cleanly under the variable', async () => {
          await withLockDir(async ({ lockDir, env }) => {
            const configPath = await createTempConfigFile('name: reg-stdin-signal', 'yaml')
            try {
              const server = await startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE: '1' },
              })
              try {
                const { exitCode } = await awaitGracefulExit(server.process, { timeoutMs: 5000 })
                expect(exitCode).toBe(0)
                expect(await fileExists(join(lockDir, LOCK_FILE))).toBe(false)
              } finally {
                await server.cleanup()
              }
            } finally {
              await cleanupTempConfigFile(configPath)
              await removeLockFile(lockDir)
            }
          })
        })
      }

      {
        await test.step('CLI-SERVER-MANAGEMENT-REGRESSION-3: restart starts the same program it runs in, from anywhere, with its environment — CLI-SERVER-022: restart works from a directory with no Sovrium source', async () => {
          await withLockDir(async ({ lockDir, env }) => {
            const configPath = await createTempConfigFile('name: reg-restart-anywhere', 'yaml')
            const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-restart-cwd-'))
            try {
              const server = await startCliWithConfigFile(configPath, { lockDir, env })
              try {
                const result = await captureCliCommand('restart', [configPath], {
                  env,
                  cwd: projectDir,
                })
                expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
                const lock = await readLockFile(lockDir)
                expect(lock.pid).not.toBe(server.process.pid)
                const response = await fetchWithRetry(`http://localhost:${lock.port}/api/health`)
                expect(response.status).toBe(200)
              } finally {
                await stopRestartedServer(lockDir)
                await server.cleanup()
              }
            } finally {
              await rm(projectDir, { recursive: true, force: true })
              await cleanupTempConfigFile(configPath)
            }
          })
        })

        await test.step('CLI-SERVER-023: restart keeps the PORT set where it runs', async () => {
          await withLockDir(async ({ lockDir, env }) => {
            const configPath = await createTempConfigFile('name: reg-restart-port', 'yaml')
            try {
              const {
                port: fixedPort,
                value: { server, result },
              } = await onAFixedPort(async (port) => {
                const booted = await startCliWithConfigFile(configPath, { lockDir, env })
                const restartEnv = { ...env, PORT: String(port) }
                const restart = await captureCliCommand('restart', [configPath], {
                  env: restartEnv,
                })
                const refusal =
                  restart.exitCode === 0
                    ? undefined
                    : await busyPortRefusalOnRestart(configPath, port, restartEnv)
                if (refusal !== undefined) {
                  await stopRestartedServer(lockDir)
                  await booted.cleanup()
                  throw new Error(refusal)
                }
                return { server: booted, result: restart }
              })
              try {
                expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
                expect((await readLockFile(lockDir)).port).toBe(fixedPort)
                const response = await fetchWithRetry(`http://localhost:${fixedPort}/api/health`)
                expect(response.status).toBe(200)
              } finally {
                await stopRestartedServer(lockDir)
                await server.cleanup()
              }
            } finally {
              await cleanupTempConfigFile(configPath)
            }
          })
        })
      }

      // ── Reload of a plain start
      await test.step('CLI-SERVER-MANAGEMENT-REGRESSION-4: a reload of a plain start applies the edit it reports, hot or by restart — CLI-SERVER-024: an edited automation runs its new definition after reload, which says the server restarted', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile(versionWebhookConfig('before'), 'yaml')
          try {
            const { port, value: server } = await onAFixedPort((reserved) =>
              startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, PORT: String(reserved) },
              })
            )
            const fixedEnv = { ...env, PORT: String(port) }
            try {
              expect(await answerOfVersionWebhook(server.url)).toBe('before')
              await writeFile(configPath, versionWebhookConfig('after'), 'utf-8')
              const reload = await captureCliCommand('reload', [], {
                env: fixedEnv,
                timeout: 150_000,
              })
              expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)
              expect(await answerOfVersionWebhook(server.url)).toBe('after')
              expect(reload.stdout).toMatch(/restarted/i)
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      })

      await test.step('CLI-SERVER-025: an edited page text is swapped in place and served after reload', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile(openingHoursPage('9h–18h'), 'yaml')
          try {
            const { port, value: server } = await onAFixedPort((reserved) =>
              startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, PORT: String(reserved) },
              })
            )
            const fixedEnv = { ...env, PORT: String(port) }
            try {
              await writeFile(configPath, openingHoursPage('10h–19h'), 'utf-8')
              const reload = await captureCliCommand('reload', [], {
                env: fixedEnv,
                timeout: 60_000,
              })
              expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)
              expect(reload.stdout).toContain('in place')
              expect(await (await fetch(`${server.url}/`)).text()).toContain('10h–19h')
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      })

      await test.step('CLI-SERVER-037: a reload run during another says reloaded only once the files saved when it was run are applied', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile(slowOpeningHours('9h–18h', 0), 'ts')
          try {
            const { port, value: server } = await onAFixedPort((reserved) =>
              startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, PORT: String(reserved) },
              })
            )
            try {
              const { second, servedHours } = await reloadDuringAReload(
                configPath,
                server.url,
                slowOpeningHours('11h–20h', 2000),
                { ...env, PORT: String(port) }
              )
              expect(second.exitCode, `${second.stdout}\n${second.stderr}`).toBe(0)
              expect(second.stdout).toContain('Configuration reloaded')
              expect(servedHours, 'the command answered for the save before it').toBe('11h–20h')
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      })

      await test.step('CLI-SERVER-038: a reload run during another that succeeds is refused with exit 1 when the files saved when it was run are refused', async () => {
        await withLockDir(async ({ lockDir, env }) => {
          const configPath = await createTempConfigFile(slowOpeningHours('9h–18h', 0), 'ts')
          try {
            const { port, value: server } = await onAFixedPort((reserved) =>
              startCliWithConfigFile(configPath, {
                lockDir,
                env: { ...env, PORT: String(reserved) },
              })
            )
            try {
              const { second, servedHours } = await reloadDuringAReload(
                configPath,
                server.url,
                slowOpeningHours('11h–20h', 2000, { component: 'horaires' }),
                { ...env, PORT: String(port) }
              )
              expect(second.exitCode, `${second.stdout}\n${second.stderr}`).toBe(1)
              expect(second.stderr).toContain('Sovrium refused this configuration')
              expect(second.stdout).not.toContain('Configuration reloaded')
              expect(servedHours).toBe('10h–19h')
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      })

      // One boot serves the refusal, the plain snapshot and the forced one; the
      // command always runs from an empty directory of its own.
      await withLockDir(async ({ lockDir, env }) => {
        const configPath = await createTempConfigFile(HEAP_BOOKS_CONFIG, 'yaml')
        const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-heap-cwd-'))
        try {
          const server = await startCliWithConfigFile(configPath, { lockDir, env })
          try {
            const pid = (await readLockFile(lockDir)).pid as number

            await test.step('CLI-SERVER-034: heap-snapshot writes nothing when the memory left is smaller than the heap, says both and names --force', async () => {
              const run = await captureCliCommand('heap-snapshot', ['--memory-limit', '32M'], {
                env,
                cwd: elsewhere,
                timeout: 90_000,
              })
              const output = `${run.stdout}\n${run.stderr}`
              expect(output).not.toMatch(/unknown command/i)
              expect(run.exitCode, output).toBe(1)
              expect(output).toMatch(/heap/i)
              expect((output.match(SIZE_FIGURE) ?? []).length, output).toBeGreaterThanOrEqual(2)
              expect(output).toContain('--force')
              expect(await filesIn(heapSnapshotDir(server.dataDir))).toEqual([])
              expect(await readdir(elsewhere)).toEqual([])
              expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            })

            await test.step('CLI-SERVER-033: heap-snapshot makes the running server write a private V8 snapshot in its data directory, and SIGUSR2 writes another', async () => {
              const run = await captureCliCommand('heap-snapshot', [], {
                env,
                cwd: elsewhere,
                timeout: 150_000,
              })
              expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
              const [snapshot, ...others] = await heapSnapshotsIn(server.dataDir)
              expect(others).toEqual([])
              expect(run.stdout).toContain(snapshot as string)
              expect((await stat(snapshot as string)).mode & 0o777).toBe(0o600)
              expect((await stat(heapSnapshotDir(server.dataDir))).mode & 0o777).toBe(0o700)
              await expectV8HeapSnapshot(snapshot as string)
              expect(await readdir(elsewhere)).toEqual([])
              expect((await readLockFile(lockDir)).pid).toBe(pid)
              expect((await fetch(`${server.url}/api/health`)).status).toBe(200)

              process.kill(pid, 'SIGUSR2')
              const both = await waitForHeapSnapshots(server.dataDir, 2, 120_000)
              const signalled = both.find((path) => path !== snapshot) as string
              expect((await stat(signalled)).mode & 0o777).toBe(0o600)
              await expectV8HeapSnapshot(signalled)
              expect((await readLockFile(lockDir)).pid).toBe(pid)
            })

            await test.step('CLI-SERVER-035: heap-snapshot --force writes the snapshot even when the memory left is smaller than the heap', async () => {
              const before = await heapSnapshotsIn(server.dataDir)
              const run = await captureCliCommand(
                'heap-snapshot',
                ['--memory-limit', '32M', '--force'],
                { env, cwd: elsewhere, timeout: 150_000 }
              )
              expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
              const added = (await heapSnapshotsIn(server.dataDir)).filter(
                (path) => !before.includes(path)
              )
              expect(added).toHaveLength(1)
              expect(run.stdout).toContain(added[0] as string)
              expect((await stat(added[0] as string)).mode & 0o777).toBe(0o600)
              await expectV8HeapSnapshot(added[0] as string)
              expect((await readLockFile(lockDir)).pid).toBe(pid)
              expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            })
          } finally {
            await server.cleanup()
          }

          await test.step('CLI-SERVER-036: heap-snapshot with no server running says so, exits 1 and writes nothing', async () => {
            await removeLockFile(lockDir)
            const run = await captureCliCommand('heap-snapshot', [], { env, cwd: elsewhere })
            const output = `${run.stdout}\n${run.stderr}`
            expect(output).not.toMatch(/unknown command/i)
            expect(output).toMatch(/no (sovrium )?server (is )?running|not running/i)
            expect(run.exitCode).toBe(1)
            expect(await readdir(elsewhere)).toEqual([])
          })
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(elsewhere, { recursive: true, force: true }).catch(() => {})
        }
      })
    }
  )
})
