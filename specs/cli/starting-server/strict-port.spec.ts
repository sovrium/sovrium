/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the strict-port rule of `sovrium start`
 *
 * Source: docs/user-stories/as-developer/cli/starting-server.md
 *         (US-CLI-STARTING-SERVER-STRICT-PORT)
 * Code:   src/infrastructure/server/bun-listener.ts (`startBunServer`),
 *         src/cli/commands/start.ts (`parseStartOptions`)
 *
 * Rebinding on another port when the configured one is busy would, under a
 * supervisor, be a silent outage: the unit is up, the proxy targets the
 * configured port, and the instance listens somewhere else. These criteria pin
 * the rule — a busy port refuses the boot whenever the port was chosen on
 * purpose (`PORT`) or the process is supervised (`SOVRIUM_STRICT_PORT=1`,
 * systemd's `INVOCATION_ID`), and only an unset `PORT` keeps the development
 * fallback.
 *
 * ## How the conflict is made real
 *
 * The spec process holds the port with a plain TCP listener on `127.0.0.1`, and
 * the server is told to bind the same interface through `SOVRIUM_BIND_HOST`,
 * the only variable the bind host is read from; left unset, the server would
 * bind `localhost` and could miss the conflict on a machine where that name
 * reaches `::1`. `HOSTNAME` is set to the same value only so the inherited one
 * a CI container exports never reaches the boot; it does not move the bind.
 *
 * `-002`, `-003` and `-004` need the DEFAULT port, 3000, busy. When something
 * else on the runner already holds 3000 the listener below fails to bind it,
 * which is fine — the port is busy either way — and the file runs serially so
 * the three never release it under one another.
 */

const BIND_HOST = '127.0.0.1'
const DEFAULT_PORT = 3000

/** Hold `port` on the bind host; resolves to `undefined` when it is already held. */
async function holdPort(port: number): Promise<Server | undefined> {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') resolve(undefined)
      else reject(error)
    })
    server.listen(port, BIND_HOST, () => resolve(server))
  })
}

/** Hold a fresh OS-assigned port and report which one it is. */
async function holdFreshPort(): Promise<{ readonly server: Server; readonly port: number }> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, BIND_HOST, resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return { server, port: address.port }
}

async function release(server: Server | undefined): Promise<void> {
  if (server === undefined) return
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

/** A private lock dir and data dir per boot, so a refusal's "no lock file" is about THIS boot. */
async function isolatedDirs(): Promise<{
  readonly lockDir: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-strict-port-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-strict-port-data-'))
  return {
    lockDir,
    dataDir,
    cleanup: async () => {
      await rm(lockDir, { recursive: true, force: true })
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

/**
 * The environment of one boot. Every strictness signal is set EXPLICITLY, to a
 * value or to the empty string: a runner started by systemd exports
 * `INVOCATION_ID` to everything under it, and a control that inherited it would
 * be measuring the runner.
 */
function bootEnv(
  dirs: { readonly lockDir: string; readonly dataDir: string },
  overrides: Readonly<Record<string, string>>
): Record<string, string> {
  return {
    SOVRIUM_LOCK_DIR: dirs.lockDir,
    SOVRIUM_DATA_DIR: dirs.dataDir,
    SOVRIUM_BIND_HOST: BIND_HOST,
    HOSTNAME: BIND_HOST,
    PORT: '',
    SOVRIUM_STRICT_PORT: '',
    INVOCATION_ID: '',
    ...overrides,
  }
}

/** How long a refused boot may take. A boot that binds anyway runs until this kills it. */
const REFUSAL_BUDGET_MS = 15_000

/** Every refusal reads the same way, whichever signal made the boot strict. */
function expectRefusal(
  result: { readonly stdout: string; readonly stderr: string; readonly exitCode: number | null },
  port: number,
  lockDir: string
): void {
  const output = `${result.stdout}\n${result.stderr}`
  expect(result.exitCode, `the boot was not refused:\n${output}`).toBe(1)
  expect(output).toMatch(new RegExp(`\\b${port}\\b`))
  expect(output).toMatch(/in use/i)
  expect(output).toMatch(/changed nothing/i)
  expect(output).not.toContain('listening on')
  expect(existsSync(join(lockDir, 'lock'))).toBe(false)
  expect(existsSync(join(lockDir, 'status.json'))).toBe(false)
}

test.describe('US-CLI-STARTING-SERVER-STRICT-PORT: Strict Port', () => {
  test.describe.configure({ mode: 'serial' })

  test(
    'CLI-START-PORT-001: An explicit PORT that another process holds refuses the boot with exit 1, names the port, changes nothing and writes no lock file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Another process listens on 127.0.0.1:<port>, and the operator's
      //        unit sets PORT to exactly that port
      const configPath = await createTempConfigFile('name: strict-port-explicit', 'yaml')
      const dirs = await isolatedDirs()
      const holder = await holdFreshPort()

      try {
        // WHEN: sovrium start boots with PORT=<that port>
        const result = await captureCliCommand('start', [configPath], {
          env: bootEnv(dirs, { PORT: String(holder.port) }),
          timeout: REFUSAL_BUDGET_MS,
        })

        // THEN: The boot is refused instead of moving to a random port — exit 1,
        //       the port named, "changed nothing", and no lock or status file
        expectRefusal(result, holder.port, dirs.lockDir)
      } finally {
        await release(holder.server)
        await dirs.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-PORT-002: With PORT unset and SOVRIUM_STRICT_PORT=1, a busy default port refuses the boot the same way',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The default port 3000 is busy on 127.0.0.1, PORT is unset, and the
      //        operator opted into strictness with SOVRIUM_STRICT_PORT=1
      const configPath = await createTempConfigFile('name: strict-port-opt-in', 'yaml')
      const dirs = await isolatedDirs()
      const holder = await holdPort(DEFAULT_PORT)

      try {
        // WHEN: sovrium start boots without a PORT
        const result = await captureCliCommand('start', [configPath], {
          env: bootEnv(dirs, { SOVRIUM_STRICT_PORT: '1' }),
          timeout: REFUSAL_BUDGET_MS,
        })

        // THEN: The busy default port refuses the boot exactly like an explicit one
        expectRefusal(result, DEFAULT_PORT, dirs.lockDir)
      } finally {
        await release(holder)
        await dirs.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-PORT-003: With PORT unset and a systemd INVOCATION_ID present, a busy default port refuses the boot the same way',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The default port 3000 is busy, PORT is unset, and the process runs
      //        under systemd — which exports INVOCATION_ID to every unit it starts
      const configPath = await createTempConfigFile('name: strict-port-systemd', 'yaml')
      const dirs = await isolatedDirs()
      const holder = await holdPort(DEFAULT_PORT)

      try {
        // WHEN: sovrium start boots with INVOCATION_ID set and no Sovrium-specific variable
        const result = await captureCliCommand('start', [configPath], {
          env: bootEnv(dirs, { INVOCATION_ID: '6f1c0d4b2e9a4c3f8d7e5a1b0c9d8e7f' }),
          timeout: REFUSAL_BUDGET_MS,
        })

        // THEN: A supervised boot is strict without the operator remembering to say so
        expectRefusal(result, DEFAULT_PORT, dirs.lockDir)
      } finally {
        await release(holder)
        await dirs.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-PORT-004: With PORT unset and no strict signal, a busy default port still falls back to an OS-assigned port and serves',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The default port 3000 is busy, and nothing says this boot is
      //        supervised — the developer running two apps side by side
      const configPath = await createTempConfigFile('name: strict-port-dev-fallback', 'yaml')
      const dirs = await isolatedDirs()
      const holder = await holdPort(DEFAULT_PORT)

      try {
        // WHEN: sovrium start boots without PORT, SOVRIUM_STRICT_PORT or INVOCATION_ID
        const server = await startCliWithConfigFile(configPath, {
          lockDir: dirs.lockDir,
          dataDir: dirs.dataDir,
          env: bootEnv(dirs, {}),
        })

        try {
          // THEN: The convenience survives — it serves on another port, and that
          //       port is the one it reports
          expect(server.port).not.toBe(DEFAULT_PORT)
          const response = await fetch(`${server.url}/api/health`)
          expect(response.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await release(holder)
        await dirs.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-PORT-005: A port another process holds on 127.0.0.1 refuses a boot that binds localhost, even where localhost also reaches ::1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Another process listens on 127.0.0.1:<port>, and the operator's
      //        unit sets PORT to that port while binding the DEFAULT host name,
      //        localhost — which on macOS reaches ::1 as well as 127.0.0.1, so a
      //        probe of one address alone never meets the holder on the other
      const configPath = await createTempConfigFile('name: strict-port-localhost', 'yaml')
      const dirs = await isolatedDirs()
      const holder = await holdFreshPort()

      try {
        // WHEN: sovrium start boots with PORT=<that port> on localhost
        const result = await captureCliCommand('start', [configPath], {
          env: bootEnv(dirs, {
            PORT: String(holder.port),
            SOVRIUM_BIND_HOST: 'localhost',
            HOSTNAME: 'localhost',
          }),
          timeout: REFUSAL_BUDGET_MS,
        })

        // THEN: The busy port is seen and the boot refused up front, exactly as
        //       when the boot binds the holder's own address (-001)
        expectRefusal(result, holder.port, dirs.lockDir)
      } finally {
        await release(holder.server)
        await dirs.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-STRICT-PORT-REGRESSION: A supervised boot refuses a busy port and a development boot keeps falling back',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const configPath = await createTempConfigFile('name: strict-port-regression', 'yaml')

      try {
        await test.step('CLI-START-PORT-001: An explicit PORT that another process holds refuses the boot', async () => {
          const dirs = await isolatedDirs()
          const holder = await holdFreshPort()
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: bootEnv(dirs, { PORT: String(holder.port) }),
              timeout: REFUSAL_BUDGET_MS,
            })
            expectRefusal(result, holder.port, dirs.lockDir)
          } finally {
            await release(holder.server)
            await dirs.cleanup()
          }
        })

        await test.step('CLI-START-PORT-002: SOVRIUM_STRICT_PORT=1 refuses a busy default port', async () => {
          const dirs = await isolatedDirs()
          const holder = await holdPort(DEFAULT_PORT)
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: bootEnv(dirs, { SOVRIUM_STRICT_PORT: '1' }),
              timeout: REFUSAL_BUDGET_MS,
            })
            expectRefusal(result, DEFAULT_PORT, dirs.lockDir)
          } finally {
            await release(holder)
            await dirs.cleanup()
          }
        })

        await test.step('CLI-START-PORT-003: a systemd INVOCATION_ID refuses a busy default port', async () => {
          const dirs = await isolatedDirs()
          const holder = await holdPort(DEFAULT_PORT)
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: bootEnv(dirs, { INVOCATION_ID: '6f1c0d4b2e9a4c3f8d7e5a1b0c9d8e7f' }),
              timeout: REFUSAL_BUDGET_MS,
            })
            expectRefusal(result, DEFAULT_PORT, dirs.lockDir)
          } finally {
            await release(holder)
            await dirs.cleanup()
          }
        })

        await test.step('CLI-START-PORT-004: an unsupervised boot still falls back and serves', async () => {
          const dirs = await isolatedDirs()
          const holder = await holdPort(DEFAULT_PORT)
          try {
            const server = await startCliWithConfigFile(configPath, {
              lockDir: dirs.lockDir,
              dataDir: dirs.dataDir,
              env: bootEnv(dirs, {}),
            })
            try {
              expect(server.port).not.toBe(DEFAULT_PORT)
              expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            } finally {
              await server.cleanup()
            }
          } finally {
            await release(holder)
            await dirs.cleanup()
          }
        })

        await test.step('CLI-STARTING-SERVER-STRICT-PORT-REGRESSION-2 + CLI-START-PORT-005: a port held on 127.0.0.1 refuses a localhost boot', async () => {
          const dirs = await isolatedDirs()
          const holder = await holdFreshPort()
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: bootEnv(dirs, {
                PORT: String(holder.port),
                SOVRIUM_BIND_HOST: 'localhost',
                HOSTNAME: 'localhost',
              }),
              timeout: REFUSAL_BUDGET_MS,
            })
            expectRefusal(result, holder.port, dirs.lockDir)
          } finally {
            await release(holder.server)
            await dirs.cleanup()
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
