/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { awaitGracefulExit } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for the Unix-socket listener and the idle exit of `sovrium start`
 *
 * Source: docs/user-stories/as-developer/cli/starting-server.md
 *         (US-CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT)
 * Code:   src/infrastructure/server/bun-listener.ts (`buildBunServeOptions`),
 *         src/infrastructure/server/lifecycle.ts (`createShutdownController`),
 *         src/infrastructure/server/lock-file.ts (`LockFileData`)
 *
 * Both variables exist for socket-activated hosting: a host-side proxy owns the
 * public socket, starts the app on the first connection and forwards to the
 * app's own Unix socket; the app exits by itself once idle and the next
 * connection starts it again.
 *
 * ## Why the idle criteria wait real time
 *
 * The floor is thirty seconds, so each idle criterion spends about forty-five.
 * A clock seam for this one timer would test the seam rather than the exit, and
 * the exit is what a supervisor depends on. `-002` and `-003` are the controls
 * that keep `-001` honest: an implementation that simply exits after thirty
 * seconds no matter what passes `-001` and fails both of them.
 *
 * ## Why the socket criteria skip on Windows
 *
 * The listener is for a Linux host behind systemd; Windows has no Unix domain
 * socket this path can use.
 */

/** Seconds of the idle window every idle criterion uses: the documented floor. */
const IDLE_SECONDS = 30

/** A cron that is always due within the idle window: every twenty seconds. */
const CRON_CONFIG = `name: idle-cron-heartbeat
automations:
  - name: heartbeat
    trigger:
      type: cron
      expression: '*/20 * * * * *'
    actions:
      - name: mark
        type: state
        operator: set
        props:
          key: heartbeat
          value: beat
`

/** One spawned server that listens on a Unix socket. */
interface SocketServer {
  readonly process: ChildProcess
  readonly socketPath: string
  readonly lockDir: string
  readonly output: () => string
  readonly cleanup: () => Promise<void>
}

/**
 * Spawn `sovrium start <config>` with `SOVRIUM_LISTEN_UNIX` pointing into a
 * private directory, and wait until the socket answers `/api/health` or the
 * process exits. `PORT` is blanked so the only listener the server could open is
 * the socket — the runner's environment never chooses one.
 */
async function startOnSocket(
  configPath: string,
  extraEnv: Readonly<Record<string, string>> = {}
): Promise<SocketServer> {
  const runDir = await mkdtemp(join(tmpdir(), 'sovrium-sock-'))
  const lockDir = join(runDir, 'state')
  const socketPath = join(runDir, 'app.sock')
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: join(runDir, 'data'),
      SOVRIUM_LISTEN_UNIX: socketPath,
      PORT: '',
      ...extraEnv,
    },
    stdio: 'pipe',
  })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && child.exitCode === null) {
    const answered = await getOverSocket(socketPath, '/api/health').then(
      (response) => response.status === 200,
      () => false
    )
    if (answered) break
    await new Promise((resolve) => setTimeout(resolve, 200))
  }

  return {
    process: child,
    socketPath,
    lockDir,
    output: () => chunks.join(''),
    cleanup: async () => {
      await awaitGracefulExit(child, { timeoutMs: 5000 })
      await rm(runDir, { recursive: true, force: true })
    },
  }
}

/** One HTTP GET over a Unix domain socket. Rejects when nothing listens there. */
function getOverSocket(
  socketPath: string,
  path: string
): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'GET', timeout: 2000 }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (part: Buffer) => parts.push(part))
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString() })
      )
    })
    req.on('timeout', () => req.destroy(new Error('socket request timed out')))
    req.on('error', reject)
    req.end()
  })
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf-8')) as Record<string, unknown>
}

/**
 * Read a sidecar file (the lock or `status.json`) once the instance has written
 * it. `/api/health` answers as soon as the listener binds, before boot's
 * awaited maintenance; the two files are written at the END of boot, just
 * before the `listening on` line. So a reader that starts at the first health
 * answer polls for them, as the manual tells supervisors to.
 */
async function readJsonOnceWritten(path: string): Promise<Record<string, unknown>> {
  let document: Record<string, unknown> | undefined
  await expect
    .poll(
      async () => {
        document = await readJson(path).catch(() => undefined)
        return document !== undefined
      },
      { message: `${path} was never written`, timeout: 20_000 }
    )
    .toBe(true)
  return document as Record<string, unknown>
}

/** Resolve with the exit code once `child` exits on its own, or `null` at the deadline. */
async function exitWithin(child: ChildProcess, budgetMs: number): Promise<number | null> {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return child.exitCode
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return child.exitCode
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test.describe('US-CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT: Unix Socket And Idle Exit', () => {
  test(
    'CLI-START-UNIX-001: With SOVRIUM_LISTEN_UNIX set, the server answers HTTP over that socket, created with mode 0660',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')

      // GIVEN: An operator who gives the app a socket path instead of a port, as a
      //        socket-activation proxy expects
      const configPath = await createTempConfigFile('name: socket-listener', 'yaml')

      try {
        // WHEN: sovrium start boots with SOVRIUM_LISTEN_UNIX=<path>
        const server = await startOnSocket(configPath)

        try {
          // THEN: HTTP is served over the socket
          const health = await getOverSocket(server.socketPath, '/api/health')
          expect(health.status, server.output()).toBe(200)
          expect(JSON.parse(health.body)).toHaveProperty('status', 'ok')

          // AND: The socket is readable and writable by the app's user and group only
          const mode = (await stat(server.socketPath)).mode & 0o777
          expect(mode.toString(8)).toBe('660')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-UNIX-002: The lock file and status.json record socketPath instead of port while the instance serves over the socket',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')

      // GIVEN: A socket-bound instance that is serving
      const configPath = await createTempConfigFile('name: socket-lock-file', 'yaml')

      try {
        const server = await startOnSocket(configPath)

        try {
          expect((await getOverSocket(server.socketPath, '/api/health')).status).toBe(200)

          // WHEN: A supervisor reads the lock file and the status file
          const lock = await readJsonOnceWritten(join(server.lockDir, 'lock'))
          const status = await readJsonOnceWritten(join(server.lockDir, 'status.json'))

          // THEN: Both name the socket the instance serves on, and neither invents a port
          expect(lock.pid).toBe(server.process.pid)
          expect(lock.socketPath).toBe(server.socketPath)
          expect(lock.port).toBeUndefined()
          expect(status.state).toBe('serving')
          expect(status.socketPath).toBe(server.socketPath)
          expect(status.port).toBeUndefined()
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-UNIX-003: sovrium stop stops a socket-bound instance and the socket file is removed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')

      // GIVEN: A socket-bound instance that is serving
      const configPath = await createTempConfigFile('name: socket-stop', 'yaml')

      try {
        const server = await startOnSocket(configPath)

        try {
          expect((await getOverSocket(server.socketPath, '/api/health')).status).toBe(200)

          // (boot is complete once its lock is written: `stop` finds the instance by it)
          await readJsonOnceWritten(join(server.lockDir, 'lock'))

          // WHEN: The operator runs sovrium stop against the same lock directory
          const stopped = await captureCliCommand('stop', [], {
            env: { SOVRIUM_LOCK_DIR: server.lockDir },
          })

          // THEN: The instance exits cleanly and leaves no socket file for the
          //       next boot to trip over
          expect(stopped.exitCode, `${stopped.stdout}\n${stopped.stderr}`).toBe(0)
          expect(await exitWithin(server.process, 5000)).toBe(0)
          expect(existsSync(server.socketPath)).toBe(false)
          expect(existsSync(join(server.lockDir, 'lock'))).toBe(false)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-UNIX-004: SOVRIUM_LISTEN_UNIX together with an explicit PORT refuses the boot with exit 1, naming both variables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')

      // GIVEN: A unit file that sets both a socket path and a port
      const configPath = await createTempConfigFile('name: socket-and-port', 'yaml')
      const runDir = await mkdtemp(join(tmpdir(), 'sovrium-sock-'))

      try {
        // WHEN: sovrium start boots with both
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_LISTEN_UNIX: join(runDir, 'app.sock'),
            PORT: '0',
            SOVRIUM_LOCK_DIR: runDir,
            SOVRIUM_DATA_DIR: runDir,
          },
          timeout: 15_000,
        })

        // THEN: There is one listener, so the boot refuses rather than picking one
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, output).toBe(1)
        expect(output).toContain('SOVRIUM_LISTEN_UNIX')
        expect(output).toContain('PORT')
        expect(output).not.toContain('listening on')
      } finally {
        await rm(runDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-IDLE-001: With SOVRIUM_IDLE_EXIT_SECONDS=30 and no traffic, the server exits 0 by itself and removes its lock file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: An instance started with a thirty-second idle window that nobody calls
      const configPath = await createTempConfigFile('name: idle-exit-quiet', 'yaml')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_IDLE_EXIT_SECONDS: String(IDLE_SECONDS) },
        })
        const bootedAt = Date.now()

        try {
          // WHEN: Nothing happens for longer than the window
          const exitCode = await exitWithin(server.process, (IDLE_SECONDS + 20) * 1000)

          // THEN: It exits by itself through the clean stop — code 0, lock removed —
          //       and not before the window has passed
          expect(exitCode, 'the server was still running after the idle window').toBe(0)
          expect(Date.now() - bootedAt).toBeGreaterThanOrEqual(IDLE_SECONDS * 1000)
          expect(existsSync(join(server.lockDir, 'lock'))).toBe(false)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-IDLE-002: Requests arriving inside the idle window keep the server running past it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: An instance with a thirty-second idle window
      const configPath = await createTempConfigFile('name: idle-exit-busy', 'yaml')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_IDLE_EXIT_SECONDS: String(IDLE_SECONDS) },
        })

        try {
          // WHEN: A visitor requests a page every ten seconds for forty-five seconds
          for (let elapsed = 0; elapsed < 45; elapsed += 10) {
            const response = await fetch(`${server.url}/api/health`)
            expect(response.status).toBe(200)
            await sleep(10_000)
          }

          // THEN: The server is still running and still answering — traffic is not idleness
          expect(server.process.exitCode).toBeNull()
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
    'CLI-START-IDLE-003: A cron trigger due within the idle window keeps an untouched server running past it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: An app whose automation runs every twenty seconds, started with a
      //        thirty-second idle window, and no HTTP traffic at all
      const configPath = await createTempConfigFile(CRON_CONFIG, 'yaml')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_IDLE_EXIT_SECONDS: String(IDLE_SECONDS) },
        })

        try {
          // WHEN: Forty-five seconds pass without a single request
          await sleep(45_000)

          // THEN: It is still running — exiting would skip the job nobody would wake it for
          expect(server.process.exitCode).toBeNull()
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
    'CLI-START-IDLE-004: A SOVRIUM_IDLE_EXIT_SECONDS below 30 refuses the boot with exit 1, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A typo that would make a hosted app restart on every other request
      const configPath = await createTempConfigFile('name: idle-exit-too-short', 'yaml')
      const runDir = await mkdtemp(join(tmpdir(), 'sovrium-idle-'))

      try {
        // WHEN: sovrium start boots with SOVRIUM_IDLE_EXIT_SECONDS=9
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_IDLE_EXIT_SECONDS: '9',
            PORT: '0',
            SOVRIUM_LOCK_DIR: runDir,
            SOVRIUM_DATA_DIR: runDir,
          },
          timeout: 15_000,
        })

        // THEN: The boot is refused, naming the variable and its floor
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, output).toBe(1)
        expect(output).toContain('SOVRIUM_IDLE_EXIT_SECONDS')
        expect(output).toContain('30')
        expect(output).not.toContain('listening on')
      } finally {
        await rm(runDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT-REGRESSION: A socket-bound instance serves, keeps running while used, exits by itself when idle, and its stop path still works',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')
      test.setTimeout(240_000)
      const configPath = await createTempConfigFile('name: socket-idle-regression', 'yaml')

      try {
        const socketServer = await startOnSocket(configPath)
        try {
          await test.step('CLI-START-UNIX-001: HTTP over the socket, mode 0660', async () => {
            const health = await getOverSocket(socketServer.socketPath, '/api/health')
            expect(health.status, socketServer.output()).toBe(200)
            expect(((await stat(socketServer.socketPath)).mode & 0o777).toString(8)).toBe('660')
          })

          await test.step('CLI-START-UNIX-002: lock and status files name the socket', async () => {
            const lock = await readJsonOnceWritten(join(socketServer.lockDir, 'lock'))
            expect(lock.socketPath).toBe(socketServer.socketPath)
            expect(lock.port).toBeUndefined()
            const status = await readJsonOnceWritten(join(socketServer.lockDir, 'status.json'))
            expect(status.socketPath).toBe(socketServer.socketPath)
            expect(status.port).toBeUndefined()
          })

          await test.step('CLI-START-UNIX-003: sovrium stop stops it and removes the socket', async () => {
            const stopped = await captureCliCommand('stop', [], {
              env: { SOVRIUM_LOCK_DIR: socketServer.lockDir },
            })
            expect(stopped.exitCode).toBe(0)
            expect(await exitWithin(socketServer.process, 5000)).toBe(0)
            expect(existsSync(socketServer.socketPath)).toBe(false)
          })
        } finally {
          await socketServer.cleanup()
        }

        await test.step('CLI-START-UNIX-004: a socket and a PORT together refuse the boot', async () => {
          const runDir = await mkdtemp(join(tmpdir(), 'sovrium-sock-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_LISTEN_UNIX: join(runDir, 'app.sock'),
                PORT: '0',
                SOVRIUM_LOCK_DIR: runDir,
                SOVRIUM_DATA_DIR: runDir,
              },
              timeout: 15_000,
            })
            expect(result.exitCode).toBe(1)
            expect(`${result.stdout}\n${result.stderr}`).toContain('SOVRIUM_LISTEN_UNIX')
          } finally {
            await rm(runDir, { recursive: true, force: true })
          }
        })

        const idleServer = await startOnSocket(configPath, {
          SOVRIUM_IDLE_EXIT_SECONDS: String(IDLE_SECONDS),
        })
        try {
          await test.step('CLI-START-IDLE-002: requests inside the window keep it running', async () => {
            for (let elapsed = 0; elapsed < 45; elapsed += 10) {
              expect((await getOverSocket(idleServer.socketPath, '/api/health')).status).toBe(200)
              await sleep(10_000)
            }
            expect(idleServer.process.exitCode).toBeNull()
          })

          await test.step('CLI-START-IDLE-001: silence lets it exit 0 and remove its lock', async () => {
            const quietSince = Date.now()
            expect(await exitWithin(idleServer.process, (IDLE_SECONDS + 20) * 1000)).toBe(0)
            expect(Date.now() - quietSince).toBeGreaterThanOrEqual((IDLE_SECONDS - 10) * 1000)
            expect(existsSync(join(idleServer.lockDir, 'lock'))).toBe(false)
          })
        } finally {
          await idleServer.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 126 s — as one test it takes 126 s, most of it real idle-window waits; split, the two halves take 74 s and 48 s
  test(
    'CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT-REGRESSION-2: A cron due within the idle window keeps the instance up, and a window below the floor refuses the boot',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      const configPath = await createTempConfigFile('name: socket-idle-regression', 'yaml')
      const cronConfigPath = await createTempConfigFile(CRON_CONFIG, 'yaml')

      try {
        await test.step('CLI-START-IDLE-003: a cron due within the window keeps it up', async () => {
          const server = await startCliWithConfigFile(cronConfigPath, {
            port: 0,
            env: { SOVRIUM_IDLE_EXIT_SECONDS: String(IDLE_SECONDS) },
          })
          try {
            await sleep(45_000)
            expect(server.process.exitCode).toBeNull()
          } finally {
            await server.cleanup()
          }
        })

        await test.step('CLI-START-IDLE-004: a window below the floor refuses the boot', async () => {
          const runDir = await mkdtemp(join(tmpdir(), 'sovrium-idle-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_IDLE_EXIT_SECONDS: '9',
                PORT: '0',
                SOVRIUM_LOCK_DIR: runDir,
                SOVRIUM_DATA_DIR: runDir,
              },
              timeout: 15_000,
            })
            expect(result.exitCode).toBe(1)
            expect(`${result.stdout}\n${result.stderr}`).toContain('SOVRIUM_IDLE_EXIT_SECONDS')
          } finally {
            await rm(runDir, { recursive: true, force: true })
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(cronConfigPath)
      }
    }
  )
})
