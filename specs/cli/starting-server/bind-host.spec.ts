/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { awaitGracefulExit } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for the bind host of `sovrium start`
 *
 * Source: docs/user-stories/as-developer/cli/starting-server.md
 *         (US-CLI-STARTING-SERVER-BIND-HOST)
 * Code:   src/cli/commands/start.ts (`parseStartOptions`),
 *         src/infrastructure/server/server.ts (the `hostname` resolution),
 *         src/infrastructure/process/security-posture.ts (`resolveBindHostname`)
 *
 * `SOVRIUM_BIND_HOST` is the one variable that names the bind host. `HOSTNAME`
 * is not read: bash sets it for every interactive shell, some Linux profiles
 * export it as the machine name, and Docker exports it as the container id. A
 * `HOSTNAME` value the boot would accept earns one line naming
 * `SOVRIUM_BIND_HOST`. These criteria pin both, and the loopback-only listener
 * of the engine the desktop app starts (`SOVRIUM_INSTALL_METHOD=desktop`).
 *
 * ## Why this file spawns the CLI itself
 *
 * `startCliWithConfigFile` pins the bind and dials what it pinned, and the bind
 * variables are precisely what is under test. Each boot here
 * sets BOTH variables explicitly — to a value or to the empty string — and
 * reads the bound address from what the server printed, so a value inherited
 * from the runner can never decide an assertion.
 */

/** What a boot printed, and how to stop it. */
interface Boot {
  /** Host of the `→ http://<host>:<port>` banner line, `undefined` if the server never bound. */
  readonly host: string | undefined
  readonly port: number | undefined
  readonly output: () => string
  readonly exitCode: () => number | null
  readonly stop: () => Promise<void>
}

const BANNER_URL = /→ http:\/\/([^\s:/]+|\[[^\]]+\]):(\d+)/

/**
 * Boot `sovrium start <config>` with exactly `env` layered over the inherited
 * environment, and resolve once it has printed its URL, exited, or spent
 * `budgetMs`. Never rejects: a server that failed to bind is an outcome the
 * criteria assert on, not a harness error.
 */
async function boot(configPath: string, env: Readonly<Record<string, string>>): Promise<Boot> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-data-'))
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      PORT: '0',
      ...env,
    },
    stdio: 'pipe',
  })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  const budgetMs = 20_000
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (BANNER_URL.test(chunks.join('')) || child.exitCode !== null) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  // Let the lines printed right after the banner (journal, warnings) arrive.
  await new Promise((resolve) => setTimeout(resolve, 300))

  const match = chunks.join('').match(BANNER_URL)
  return {
    host: match?.[1],
    port: match?.[2] === undefined ? undefined : Number(match[2]),
    output: () => chunks.join(''),
    exitCode: () => child.exitCode,
    stop: async () => {
      await awaitGracefulExit(child, { timeoutMs: 5000 })
      await rm(lockDir, { recursive: true, force: true })
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

/** The lines of `output` that mention `needle`. */
function linesMentioning(output: string, needle: string): readonly string[] {
  return output.split('\n').filter((line) => line.includes(needle))
}

/**
 * GET `/api/health` on `port`, connecting to `connectHost` but sending `Host:
 * addressedAs` — what a browser does when a name it resolved points at this
 * machine. Resolves with the status.
 */
function healthAddressedAs(
  connectHost: string,
  port: number,
  addressedAs: string
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const outgoing = httpRequest(
      {
        hostname: connectHost,
        port,
        path: '/api/health',
        method: 'GET',
        headers: { host: addressedAs },
      },
      (incoming) => {
        incoming.resume()
        resolve(incoming.statusCode ?? 0)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

test.describe('US-CLI-STARTING-SERVER-BIND-HOST: Bind Host', () => {
  test(
    'CLI-START-BIND-001: SOVRIUM_BIND_HOST sets the interface the server binds and wins over a HOSTNAME the shell exported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The operator sets SOVRIUM_BIND_HOST=127.0.0.1, and the shell that
      //        launched the process exported its own machine name as HOSTNAME
      const configPath = await createTempConfigFile('name: bind-host-wins', 'yaml')

      try {
        // WHEN: sovrium start boots
        const server = await boot(configPath, {
          SOVRIUM_BIND_HOST: '127.0.0.1',
          HOSTNAME: 'build-box-17.invalid',
        })

        try {
          // THEN: It binds the interface the operator chose, not the machine name
          expect(server.host, server.output()).toBe('127.0.0.1')
          const response = await fetch(`http://127.0.0.1:${server.port}/api/health`)
          expect(response.status).toBe(200)

          // AND: Using the Sovrium variable earns no deprecation line
          expect(linesMentioning(server.output(), 'deprecated')).toEqual([])
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-002: HOSTNAME is not read as the bind address: the server binds localhost and prints one line naming the SOVRIUM_BIND_HOST value to set instead',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A deployment that sets HOSTNAME=127.0.0.1 and nothing else
      const configPath = await createTempConfigFile('name: bind-host-hostname-retired', 'yaml')

      try {
        // WHEN: sovrium start boots
        const server = await boot(configPath, { SOVRIUM_BIND_HOST: '', HOSTNAME: '127.0.0.1' })

        try {
          // THEN: HOSTNAME decides nothing: the server binds the default, localhost
          expect(server.host, server.output()).toBe('localhost')
          expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)

          // AND: Exactly one line says HOSTNAME is not read and names the
          //      SOVRIUM_BIND_HOST value that binds the same address — a value the boot
          //      accepts, since 127.0.0.1 is an IP literal
          const notices = linesMentioning(server.output(), 'HOSTNAME')
          expect(notices, server.output()).toHaveLength(1)
          expect(notices[0]).toMatch(/no longer/i)
          expect(notices[0]).toContain('SOVRIUM_BIND_HOST=127.0.0.1')
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-003: SOVRIUM_BIND_HOST=0.0.0.0 binds every interface and prints the reachable-bind warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A container deployment that sets SOVRIUM_BIND_HOST=0.0.0.0 and has
      //        not set BASE_URL
      const configPath = await createTempConfigFile('name: bind-host-every-interface', 'yaml')

      try {
        // WHEN: sovrium start boots
        const server = await boot(configPath, {
          SOVRIUM_BIND_HOST: '0.0.0.0',
          HOSTNAME: '',
          BASE_URL: '',
        })

        try {
          // THEN: It binds every interface, so loopback answers too
          expect(server.host, server.output()).toBe('0.0.0.0')
          expect((await fetch(`http://127.0.0.1:${server.port}/api/health`)).status).toBe(200)

          // AND: The posture reads the same bind — the banner still warns that a
          //      reachable server has no public origin
          expect(server.output()).toContain('BASE_URL is not set while the server binds 0.0.0.0')
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-004: An invalid SOVRIUM_BIND_HOST refuses the boot with exit 1, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A value that is neither localhost nor an IP literal — the machine
      //        name an operator pasted from `hostname`
      const configPath = await createTempConfigFile('name: bind-host-invalid', 'yaml')
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-invalid-'))

      try {
        // WHEN: sovrium start boots with it
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_BIND_HOST: 'studio-macbook.local',
            HOSTNAME: '',
            PORT: '0',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: lockDir,
          },
          timeout: 15_000,
        })

        // THEN: The boot stops before binding anything, and says which variable to fix
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, output).toBe(1)
        expect(output).toContain('SOVRIUM_BIND_HOST')
        expect(output).toContain('studio-macbook.local')
        expect(output).not.toContain('listening on')
      } finally {
        await rm(lockDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-005: With neither SOVRIUM_BIND_HOST nor HOSTNAME set, the server binds localhost and prints no deprecation line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Neither variable is set — the CI container's own HOSTNAME is
      //        blanked so the control measures the default, not the runner
      const configPath = await createTempConfigFile('name: bind-host-default', 'yaml')

      try {
        // WHEN: sovrium start boots
        const server = await boot(configPath, { SOVRIUM_BIND_HOST: '', HOSTNAME: '' })

        try {
          // THEN: It binds localhost, and says nothing about HOSTNAME
          expect(server.host, server.output()).toBe('localhost')
          expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)
          expect(linesMentioning(server.output(), 'SOVRIUM_BIND_HOST')).toEqual([])
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-006: The default loopback bind answers 404 to a request addressed to a name that is not the machine, while a SOVRIUM_BIND_HOST=0.0.0.0 bind serves the name it is reached by',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Neither variable is set, so the server binds localhost, with no
      //        BASE_URL and no declared proxy — a developer's own machine
      const configPath = await createTempConfigFile('name: bind-host-names', 'yaml')

      try {
        const local = await boot(configPath, {
          SOVRIUM_BIND_HOST: '',
          HOSTNAME: '',
          BASE_URL: '',
          TRUSTED_PROXY_HOPS: '',
        })

        try {
          expect(local.port, local.output()).toBeDefined()
          const port = local.port ?? 0

          // WHEN: A browser reaches it under a name that resolved to 127.0.0.1
          // THEN: Nothing is served under that name
          expect(await healthAddressedAs('localhost', port, `build-box.lan:${port}`)).toBe(404)

          // AND (control): The machine's own names are served
          expect(await healthAddressedAs('localhost', port, `localhost:${port}`)).toBe(200)
          expect(await healthAddressedAs('localhost', port, `127.0.0.1:${port}`)).toBe(200)
        } finally {
          await local.stop()
        }

        // WHEN: The operator binds every interface instead
        const shared = await boot(configPath, {
          SOVRIUM_BIND_HOST: '0.0.0.0',
          HOSTNAME: '',
          BASE_URL: '',
          TRUSTED_PROXY_HOPS: '',
        })

        try {
          // THEN: The server is reached by its network name, and serves it
          const port = shared.port ?? 0
          expect(await healthAddressedAs('127.0.0.1', port, `build-box.lan:${port}`)).toBe(200)
        } finally {
          await shared.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-BIND-007: A machine name inherited as HOSTNAME never moves the server off localhost and earns no line recommending it as a bind value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The login shell exported the machine's own name as HOSTNAME, as
      //        some Linux distributions do from their profile scripts, and the
      //        operator never set SOVRIUM_BIND_HOST
      const configPath = await createTempConfigFile('name: bind-host-inherited-name', 'yaml')

      try {
        // WHEN: sovrium start boots
        const server = await boot(configPath, {
          SOVRIUM_BIND_HOST: '',
          HOSTNAME: 'build-box-17.invalid',
        })

        try {
          // THEN: The server binds localhost, the same as with nothing set
          expect(server.host, server.output()).toBe('localhost')
          expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)

          // AND: No line mentions HOSTNAME — above all none telling the operator
          //      to set SOVRIUM_BIND_HOST to a machine name, which the boot refuses.
          //      The banner printed above is the control that output was read.
          expect(server.output()).toContain('→ http://localhost:')
          expect(linesMentioning(server.output(), 'HOSTNAME')).toEqual([])
          expect(server.output()).not.toContain('SOVRIUM_BIND_HOST=build-box-17.invalid')
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    "CLI-START-BIND-008: Under the desktop app's marker the engine listens on loopback whatever HOSTNAME holds, and prints no line recommending a bind value",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desktop app starts the engine (SOVRIUM_INSTALL_METHOD=desktop)
      //        and hands it the environment of the session it was opened from
      const configPath = await createTempConfigFile('name: bind-host-desktop', 'yaml')

      try {
        // WHEN: That session exported the machine's name as HOSTNAME
        const named = await boot(configPath, {
          SOVRIUM_INSTALL_METHOD: 'desktop',
          SOVRIUM_BIND_HOST: '',
          HOSTNAME: 'build-box-17.invalid',
        })

        try {
          // THEN: The engine listens on localhost, where the desktop app looks for it
          expect(named.host, named.output()).toBe('localhost')
          expect((await fetch(`http://localhost:${named.port}/api/health`)).status).toBe(200)
          expect(linesMentioning(named.output(), 'HOSTNAME')).toEqual([])
        } finally {
          await named.stop()
        }

        // WHEN: It exported an address instead — one outside loopback, taken from
        //       the documentation range so no machine owns it
        const addressed = await boot(configPath, {
          SOVRIUM_INSTALL_METHOD: 'desktop',
          SOVRIUM_BIND_HOST: '',
          HOSTNAME: '192.0.2.1',
        })

        try {
          // THEN: The engine still listens on localhost
          expect(addressed.host, addressed.output()).toBe('localhost')
          expect((await fetch(`http://localhost:${addressed.port}/api/health`)).status).toBe(200)

          // AND: Nothing tells the person to set SOVRIUM_BIND_HOST=192.0.2.1,
          //      a value the desktop app's engine refuses (CLI-START-BIND-009)
          expect(linesMentioning(addressed.output(), 'HOSTNAME')).toEqual([])
          expect(addressed.output()).not.toContain('SOVRIUM_BIND_HOST=192.0.2.1')
        } finally {
          await addressed.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    "CLI-START-BIND-009: Under the desktop app's marker a SOVRIUM_BIND_HOST outside loopback refuses the boot with exit 1, naming the variable and loopback, while a loopback value starts",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desktop app starts the engine, and the session it was opened
      //        from carries a SOVRIUM_BIND_HOST outside loopback — an address of
      //        the documentation range, so no machine owns it
      const configPath = await createTempConfigFile('name: bind-host-desktop-refusal', 'yaml')
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-desktop-'))

      try {
        // WHEN: sovrium start boots with it
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_INSTALL_METHOD: 'desktop',
            SOVRIUM_BIND_HOST: '192.0.2.1',
            HOSTNAME: '',
            PORT: '0',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: lockDir,
          },
          timeout: 15_000,
        })

        // THEN: The boot stops before listening, naming the variable and saying
        //       the desktop app's engine listens on loopback only
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, output).toBe(1)
        expect(output).toContain('SOVRIUM_BIND_HOST')
        expect(output).toContain('192.0.2.1')
        expect(output).toMatch(/loopback/i)
        expect(output).not.toMatch(BANNER_URL)

        // AND (control): A loopback value starts, on the address it names
        const loopback = await boot(configPath, {
          SOVRIUM_INSTALL_METHOD: 'desktop',
          SOVRIUM_BIND_HOST: '127.0.0.1',
          HOSTNAME: '',
        })
        try {
          expect(loopback.host, loopback.output()).toBe('127.0.0.1')
          expect((await fetch(`http://127.0.0.1:${loopback.port}/api/health`)).status).toBe(200)
        } finally {
          await loopback.stop()
        }
      } finally {
        await rm(lockDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-BIND-HOST-REGRESSION: The bind host comes from SOVRIUM_BIND_HOST, HOSTNAME is not read, the desktop engine stays on loopback, and a bad value stops the boot',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const configPath = await createTempConfigFile('name: bind-host-regression', 'yaml')

      try {
        await test.step('CLI-START-BIND-001: SOVRIUM_BIND_HOST wins over an exported HOSTNAME', async () => {
          const server = await boot(configPath, {
            SOVRIUM_BIND_HOST: '127.0.0.1',
            HOSTNAME: 'build-box-17.invalid',
          })
          try {
            expect(server.host, server.output()).toBe('127.0.0.1')
            expect((await fetch(`http://127.0.0.1:${server.port}/api/health`)).status).toBe(200)
            expect(linesMentioning(server.output(), 'deprecated')).toEqual([])
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-002: HOSTNAME is not read, and one line names the SOVRIUM_BIND_HOST to set', async () => {
          const server = await boot(configPath, { SOVRIUM_BIND_HOST: '', HOSTNAME: '127.0.0.1' })
          try {
            expect(server.host, server.output()).toBe('localhost')
            expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)
            const notices = linesMentioning(server.output(), 'HOSTNAME')
            expect(notices, server.output()).toHaveLength(1)
            expect(notices[0]).toMatch(/no longer/i)
            expect(notices[0]).toContain('SOVRIUM_BIND_HOST=127.0.0.1')
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-003: 0.0.0.0 binds every interface and keeps the posture warning', async () => {
          const server = await boot(configPath, {
            SOVRIUM_BIND_HOST: '0.0.0.0',
            HOSTNAME: '',
            BASE_URL: '',
          })
          try {
            expect(server.host, server.output()).toBe('0.0.0.0')
            expect((await fetch(`http://127.0.0.1:${server.port}/api/health`)).status).toBe(200)
            expect(server.output()).toContain('BASE_URL is not set while the server binds 0.0.0.0')
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-004: an invalid value refuses the boot', async () => {
          const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-invalid-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_BIND_HOST: 'studio-macbook.local',
                HOSTNAME: '',
                PORT: '0',
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: lockDir,
              },
              timeout: 15_000,
            })
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(1)
            expect(`${result.stdout}\n${result.stderr}`).toContain('SOVRIUM_BIND_HOST')
          } finally {
            await rm(lockDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-START-BIND-005: the default stays localhost, silently', async () => {
          const server = await boot(configPath, { SOVRIUM_BIND_HOST: '', HOSTNAME: '' })
          try {
            expect(server.host, server.output()).toBe('localhost')
            expect(linesMentioning(server.output(), 'SOVRIUM_BIND_HOST')).toEqual([])
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-006: the loopback default answers 404 under a name that is not the machine, a 0.0.0.0 bind serves it', async () => {
          const unset = {
            SOVRIUM_BIND_HOST: '',
            HOSTNAME: '',
            BASE_URL: '',
            TRUSTED_PROXY_HOPS: '',
          }
          const local = await boot(configPath, unset)
          try {
            const port = local.port ?? 0
            expect(await healthAddressedAs('localhost', port, `build-box.lan:${port}`)).toBe(404)
            expect(await healthAddressedAs('localhost', port, `localhost:${port}`)).toBe(200)
            expect(await healthAddressedAs('localhost', port, `127.0.0.1:${port}`)).toBe(200)
          } finally {
            await local.stop()
          }
          const shared = await boot(configPath, { ...unset, SOVRIUM_BIND_HOST: '0.0.0.0' })
          try {
            const port = shared.port ?? 0
            expect(await healthAddressedAs('127.0.0.1', port, `build-box.lan:${port}`)).toBe(200)
          } finally {
            await shared.stop()
          }
        })

        await test.step('CLI-START-BIND-007: a machine name in HOSTNAME keeps localhost and earns no line', async () => {
          const server = await boot(configPath, {
            SOVRIUM_BIND_HOST: '',
            HOSTNAME: 'build-box-17.invalid',
          })
          try {
            expect(server.host, server.output()).toBe('localhost')
            expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)
            expect(server.output()).toContain('→ http://localhost:')
            expect(linesMentioning(server.output(), 'HOSTNAME')).toEqual([])
            expect(server.output()).not.toContain('SOVRIUM_BIND_HOST=build-box-17.invalid')
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-008: under the desktop marker an address in HOSTNAME keeps the engine on localhost, silently', async () => {
          const server = await boot(configPath, {
            SOVRIUM_INSTALL_METHOD: 'desktop',
            SOVRIUM_BIND_HOST: '',
            HOSTNAME: '192.0.2.1',
          })
          try {
            expect(server.host, server.output()).toBe('localhost')
            expect((await fetch(`http://localhost:${server.port}/api/health`)).status).toBe(200)
            expect(linesMentioning(server.output(), 'HOSTNAME')).toEqual([])
            expect(server.output()).not.toContain('SOVRIUM_BIND_HOST=192.0.2.1')
          } finally {
            await server.stop()
          }
        })

        await test.step('CLI-START-BIND-009: under the desktop marker a SOVRIUM_BIND_HOST outside loopback refuses the boot', async () => {
          const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-bind-host-desktop-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_INSTALL_METHOD: 'desktop',
                SOVRIUM_BIND_HOST: '192.0.2.1',
                HOSTNAME: '',
                PORT: '0',
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: lockDir,
              },
              timeout: 15_000,
            })
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).toBe(1)
            expect(output).toContain('SOVRIUM_BIND_HOST')
            expect(output).toContain('192.0.2.1')
            expect(output).toMatch(/loopback/i)
            expect(output).not.toMatch(BANNER_URL)
          } finally {
            await rm(lockDir, { recursive: true, force: true })
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
