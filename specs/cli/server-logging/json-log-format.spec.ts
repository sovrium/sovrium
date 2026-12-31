/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
 * E2E Tests for `SOVRIUM_LOG_FORMAT=json`
 *
 * Source: docs/user-stories/as-developer/cli/server-logging.md
 *         (US-CLI-SERVER-LOGGING-JSON-FORMAT)
 * Code:   src/infrastructure/telemetry/observability-runtime.ts (`stdoutLogger`),
 *         src/infrastructure/logging/startup-summary.ts (the banner)
 *
 * By default the server writes two human shapes — the development journal and the
 * production `[<ISO>] [<LEVEL>] message` line — plus a decorated banner. A log
 * collector reads none of them without a regular expression. These criteria pin a
 * third shape, one JSON object per line, chosen by the operator.
 *
 * ## Why stdout and stderr are captured apart
 *
 * The stream IS part of the contract (debug and info on stdout, warn and error
 * on stderr), so a merged capture could not tell a warning written to the
 * wrong stream from one written to the right one.
 *
 * ## Why the boot uses the precompiled stylesheet
 *
 * Compiling CSS at boot lets the optimiser print its own diagnostics, which the
 * harness never sees because it always hands the server a precompiled file.
 * These boots do the same, so they measure Sovrium's output, not a native
 * dependency's.
 */

/** One server run, its two streams captured separately. */
interface Run {
  readonly stdout: string
  readonly stderr: string
  readonly port: number | undefined
}

const URL_IN_OUTPUT = /http:\/\/[^\s:"]+:(\d+)/

/**
 * Boot `sovrium start <config>` in production mode with `env`, run `during`
 * against it, then stop it with SIGTERM so the shutdown records are captured
 * too. Resolves with whatever both streams carried, whether or not it booted.
 */
async function runServer(
  configPath: string,
  env: Readonly<Record<string, string>>,
  during: (baseUrl: string) => Promise<void> = async () => {}
): Promise<Run> {
  const runDir = await mkdtemp(join(tmpdir(), 'sovrium-json-log-'))
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: join(runDir, 'state'),
      SOVRIUM_DATA_DIR: join(runDir, 'data'),
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '127.0.0.1',
      PORT: '0',
      ...(process.env.TEST_PRECOMPILED_CSS_PATH
        ? { SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH }
        : {}),
      ...env,
    },
    stdio: 'pipe',
  })
  const out: string[] = []
  const err: string[] = []
  child.stdout?.on('data', (data: Buffer) => out.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => err.push(data.toString()))

  try {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline && child.exitCode === null) {
      if (out.join('').includes('listening on')) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const port = out.join('').match(URL_IN_OUTPUT)?.[1]
    if (port !== undefined && child.exitCode === null) {
      await during(`http://127.0.0.1:${port}`)
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    await awaitGracefulExit(child, { timeoutMs: 5000 })
    return {
      stdout: out.join(''),
      stderr: err.join(''),
      port: port === undefined ? undefined : Number(port),
    }
  } finally {
    await rm(runDir, { recursive: true, force: true })
  }
}

/** The non-empty lines of one stream. */
function linesOf(stream: string): readonly string[] {
  return stream.split('\n').filter((line) => line.trim() !== '')
}

/** Parse each non-empty line; a line that is not a JSON object fails, quoting it. */
function recordsOf(stream: string): readonly Record<string, unknown>[] {
  return linesOf(stream).map((line) => {
    const parsed = ((): unknown => {
      try {
        return JSON.parse(line)
      } catch {
        return undefined
      }
    })()
    expect(
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed),
      `not a JSON object: ${line}`
    ).toBe(true)
    return parsed as Record<string, unknown>
  })
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

test.describe('US-CLI-SERVER-LOGGING-JSON-FORMAT: JSON Log Format', () => {
  test(
    'CLI-LOG-JSON-001: With SOVRIUM_LOG_FORMAT=json, every non-empty line on stdout and stderr is one JSON object with string time, level and message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A production instance whose operator ships its output to a JSON log collector
      const configPath = await createTempConfigFile('name: json-logs-every-line', 'yaml')

      try {
        // WHEN: It boots, serves a request, and is stopped
        const run = await runServer(configPath, { SOVRIUM_LOG_FORMAT: 'json' }, async (url) => {
          await fetch(`${url}/api/health`)
        })

        // THEN: The capture is not empty — the boot, its banner and its stop are all in it
        expect(run.stdout, run.stderr).toContain('listening on')
        expect(run.stdout).toContain('stopped')

        // AND: Not one line, on either stream, is plain text
        for (const record of [...recordsOf(run.stdout), ...recordsOf(run.stderr)]) {
          expect(typeof record.time).toBe('string')
          expect(typeof record.level).toBe('string')
          expect(typeof record.message).toBe('string')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-JSON-002: The listening record is an info object on stdout whose time is ISO 8601 and whose message names the bound URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A production instance with JSON logs
      const configPath = await createTempConfigFile('name: json-logs-listening', 'yaml')

      try {
        // WHEN: It boots
        const run = await runServer(configPath, { SOVRIUM_LOG_FORMAT: 'json' })

        // THEN: The lifecycle record a supervisor waits for is a structured info record
        const listening = recordsOf(run.stdout).find((record) =>
          String(record.message).includes('listening on')
        )
        expect(listening, run.stdout).toBeDefined()
        expect(listening?.level).toBe('info')
        expect(String(listening?.time)).toMatch(ISO_INSTANT)
        expect(listening?.message).toContain(`http://127.0.0.1:${run.port}`)
        expect(run.stderr).not.toContain('listening on')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-JSON-003: The structured attributes of a record are top-level keys of its object, as request.id is on an access-log record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A production instance with JSON logs and the access log on
      const configPath = await createTempConfigFile('name: json-logs-attributes', 'yaml')

      try {
        // WHEN: A client requests the health route
        const run = await runServer(
          configPath,
          { SOVRIUM_LOG_FORMAT: 'json', LOG_LEVEL: 'debug' },
          async (url) => {
            expect((await fetch(`${url}/api/health`)).status).toBe(200)
          }
        )

        // THEN: Its access-log record carries the request id as a key a collector
        //       can index, not only as text inside the message
        const access = recordsOf(run.stdout).find((record) =>
          String(record.message).startsWith('<-- GET /api/health 200')
        )
        expect(access, run.stdout).toBeDefined()
        expect(access?.level).toBe('debug')
        expect(typeof access?.['request.id']).toBe('string')
        expect(String(access?.['request.id']).length).toBeGreaterThan(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-JSON-004: A warning is a warn object written to stderr and never to stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A production instance with JSON logs whose lock directory sits
      //        below a regular file — the server reports it and keeps serving
      const configPath = await createTempConfigFile('name: json-logs-warning', 'yaml')
      const blockDir = await mkdtemp(join(tmpdir(), 'sovrium-json-log-block-'))
      const blocker = join(blockDir, 'not-a-directory')
      await writeFile(blocker, 'occupied\n', 'utf-8')

      try {
        // WHEN: It boots and cannot write its lock file
        const run = await runServer(configPath, {
          SOVRIUM_LOG_FORMAT: 'json',
          SOVRIUM_LOCK_DIR: join(blocker, 'state'),
        })

        // THEN: The warning is a warn record on stderr
        const warning = recordsOf(run.stderr).find((record) =>
          String(record.message).includes('could not write the lock file')
        )
        expect(warning, run.stderr).toBeDefined()
        expect(warning?.level).toBe('warn')

        // AND: stdout carries the boot but not the warning
        expect(run.stdout).toContain('listening on')
        expect(run.stdout).not.toContain('could not write the lock file')
      } finally {
        await rm(blockDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-JSON-005: An unknown SOVRIUM_LOG_FORMAT refuses the boot with exit 1, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An operator who guessed the value a different tool uses
      const configPath = await createTempConfigFile('name: json-logs-bad-value', 'yaml')
      const runDir = await mkdtemp(join(tmpdir(), 'sovrium-json-log-bad-'))

      try {
        // WHEN: sovrium start boots with SOVRIUM_LOG_FORMAT=logfmt
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_LOG_FORMAT: 'logfmt',
            PORT: '0',
            SOVRIUM_LOCK_DIR: runDir,
            SOVRIUM_DATA_DIR: runDir,
          },
          timeout: 15_000,
        })

        // THEN: The boot stops and names the variable and the values it takes
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, output).toBe(1)
        expect(output).toContain('SOVRIUM_LOG_FORMAT')
        expect(output).toContain('json')
        expect(output).not.toContain('listening on')
      } finally {
        await rm(runDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-JSON-FORMAT-REGRESSION: A JSON-format boot, request and warning are all machine-readable, and a bad format value stops the boot',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const configPath = await createTempConfigFile('name: json-logs-regression', 'yaml')
      const blockDir = await mkdtemp(join(tmpdir(), 'sovrium-json-log-block-'))
      const blocker = join(blockDir, 'not-a-directory')
      await writeFile(blocker, 'occupied\n', 'utf-8')

      try {
        const run = await runServer(
          configPath,
          {
            SOVRIUM_LOG_FORMAT: 'json',
            LOG_LEVEL: 'debug',
            SOVRIUM_LOCK_DIR: join(blocker, 'state'),
          },
          async (url) => {
            expect((await fetch(`${url}/api/health`)).status).toBe(200)
          }
        )

        await test.step('CLI-LOG-JSON-001: every line on both streams is a JSON object', async () => {
          expect(run.stdout, run.stderr).toContain('listening on')
          for (const record of [...recordsOf(run.stdout), ...recordsOf(run.stderr)]) {
            expect(typeof record.time).toBe('string')
            expect(typeof record.level).toBe('string')
            expect(typeof record.message).toBe('string')
          }
        })

        await test.step('CLI-LOG-JSON-002: the listening record is info, ISO-timed, on stdout', async () => {
          const listening = recordsOf(run.stdout).find((record) =>
            String(record.message).includes('listening on')
          )
          expect(listening?.level).toBe('info')
          expect(String(listening?.time)).toMatch(ISO_INSTANT)
          expect(listening?.message).toContain(`http://127.0.0.1:${run.port}`)
        })

        await test.step('CLI-LOG-JSON-003: the access-log record carries request.id as a key', async () => {
          const access = recordsOf(run.stdout).find((record) =>
            String(record.message).startsWith('<-- GET /api/health 200')
          )
          expect(typeof access?.['request.id']).toBe('string')
        })

        await test.step('CLI-LOG-JSON-004: the warning is a warn record on stderr only', async () => {
          const warning = recordsOf(run.stderr).find((record) =>
            String(record.message).includes('could not write the lock file')
          )
          expect(warning?.level).toBe('warn')
          expect(run.stdout).not.toContain('could not write the lock file')
        })

        await test.step('CLI-LOG-JSON-005: an unknown format value refuses the boot', async () => {
          const runDir = await mkdtemp(join(tmpdir(), 'sovrium-json-log-bad-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_LOG_FORMAT: 'logfmt',
                PORT: '0',
                SOVRIUM_LOCK_DIR: runDir,
                SOVRIUM_DATA_DIR: runDir,
              },
              timeout: 15_000,
            })
            expect(result.exitCode).toBe(1)
            expect(`${result.stdout}\n${result.stderr}`).toContain('SOVRIUM_LOG_FORMAT')
          } finally {
            await rm(runDir, { recursive: true, force: true })
          }
        })
      } finally {
        await rm(blockDir, { recursive: true, force: true })
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
