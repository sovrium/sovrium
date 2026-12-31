/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { generateTestDatabaseName } from '@/specs/fixtures/database'
import { awaitGracefulExit, getTemplateManager } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { POSTGRES_14, startDatabaseRelay, type DatabaseRelay } from '@/specs/helpers/database-relay'

/**
 * E2E Tests for a `sovrium start` whose database is unreachable
 *
 * Source: docs/user-stories/as-developer/cli/starting-server.md
 *         (US-CLI-STARTING-SERVER-DEGRADED-DATABASE)
 * Code:   src/application/use-cases/server/start-server.ts (`migrateOrHoldListener`),
 *         src/infrastructure/server/degraded-listener.ts
 *
 * When PostgreSQL refuses connections at boot, the port is held at 503 until the
 * database answers, and the boot then completes in the same process. Exiting instead
 * would, under a restarting supervisor, turn a degraded instance into one the proxy
 * answers 502 for.
 *
 * ## Why this file spawns the CLI itself
 *
 * `startCliWithConfigFile` resolves once the server answers anything, which is
 * fine, but the recovery criterion needs the child's identity across the whole
 * degraded phase — its exit code, and that the port never changed — so each
 * boot here keeps its own handle on the process it started.
 */

/** A PostgreSQL database of the spec's own, reached through a relay. Dropped by `release`. */
async function relayedDatabase(workerIndex: number): Promise<{
  readonly relay: DatabaseRelay
  /** The database itself, with no relay before it. */
  readonly directUrl: string
  readonly release: () => Promise<void>
}> {
  const manager = await getTemplateManager()
  const name = generateTestDatabaseName({ workerIndex })
  const directUrl = await manager.duplicateTemplate(name)
  const relay = await startDatabaseRelay(directUrl)
  return {
    relay,
    directUrl,
    release: async () => {
      await relay.close()
      await manager.dropTestDatabase(name)
    },
  }
}

/** What a boot printed, and how to reach and stop it. */
interface Boot {
  readonly child: ChildProcess
  /** Port of the first `listening on http://127.0.0.1:<port>` line, `undefined` if it never bound. */
  readonly port: number | undefined
  readonly output: () => string
  readonly stop: () => Promise<void>
}

const LISTENING_LINE = /listening on http:\/\/127\.0\.0\.1:(\d+)/

/**
 * Boot `sovrium start <config>` against `databaseUrl`, with local file storage
 * so the migrator's `SELECT 1` is the first thing to touch the database, and
 * resolve once it has printed a `listening on` line, exited, or spent its
 * budget. Never rejects: a server that did not bind is an outcome.
 */
async function boot(configPath: string, databaseUrl: string): Promise<Boot> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-data-'))
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      PORT: '0',
      DATABASE_URL: databaseUrl,
      STORAGE_PROVIDER: 'local',
      STORAGE_LOCAL_DIRECTORY: join(dataDir, 'uploads'),
    },
    stdio: 'pipe',
  })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (LISTENING_LINE.test(chunks.join('')) || child.exitCode !== null) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const match = chunks.join('').match(LISTENING_LINE)
  return {
    child,
    port: match?.[1] === undefined ? undefined : Number(match[1]),
    output: () => chunks.join(''),
    stop: async () => {
      await awaitGracefulExit(child, { timeoutMs: 5000 })
      await rm(lockDir, { recursive: true, force: true })
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

/** Poll `url` until it answers `status`, or give up after `budgetMs`. */
async function waitForStatus(url: string, status: number, budgetMs: number): Promise<Response> {
  const deadline = Date.now() + budgetMs
  const attempts: Response[] = []
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.status === status) return response
      attempts.push(response)
    } catch {
      // Not listening yet; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const last = attempts.at(-1)
  throw new Error(
    `${url} never answered ${status} within ${budgetMs} ms (last: ${last?.status ?? 'no answer'})`
  )
}

/** Every schema of the database but PostgreSQL's own, removed: one no app has started on. */
const EMPTY_THE_DATABASE = `
  DO $$ DECLARE name text; BEGIN
    FOR name IN SELECT nspname FROM pg_namespace
      WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
    LOOP EXECUTE format('DROP SCHEMA %I CASCADE', name); END LOOP;
    CREATE SCHEMA public;
  END $$`

/** How many tables and extensions a start left in the database. */
const WHAT_A_START_LEFT = `
  SELECT (SELECT count(*)::int FROM information_schema.tables
           WHERE table_schema NOT IN ('pg_catalog', 'information_schema')) AS tables,
         (SELECT count(*)::int FROM pg_extension WHERE extname <> 'plpgsql') AS extensions`

/** 005: a server older than PostgreSQL 15 is refused before anything is written there. */
async function expectOldPostgresRefused(workerIndex: number): Promise<void> {
  const { relay, directUrl, release } = await relayedDatabase(workerIndex)
  const direct = new Pool({ connectionString: directUrl, max: 1 })
  const ofFourteen = await startDatabaseRelay(directUrl, POSTGRES_14)
  const asked = new Pool({ connectionString: ofFourteen.url, max: 1 })
  const configPath = await createTempConfigFile('name: old-postgres', 'yaml')
  const left = async () => (await direct.query(WHAT_A_START_LEFT)).rows[0]
  try {
    await direct.query(EMPTY_THE_DATABASE)
    expect(await left()).toEqual({ tables: 0, extensions: 0 })
    const { rows } = await asked.query('SHOW server_version_num')
    expect(rows, 'the server says it is 14').toEqual([{ server_version_num: POSTGRES_14 }])

    // WHEN: the app starts on it
    const refused = await boot(configPath, ofFourteen.url)
    await refused.stop()

    // THEN: it exits 1, one sentence naming the version found and the version needed
    expect(refused.port, refused.output()).toBeUndefined()
    expect(refused.child.exitCode, refused.output()).toBe(1)
    const said = refused
      .output()
      .split('\n')
      .filter((line) => line.includes('PostgreSQL 15'))
    expect(said, refused.output()).toHaveLength(1)
    expect(said[0]).toContain('14.12')

    // AND: it wrote nothing there
    expect(await left(), 'after the refusal').toEqual({ tables: 0, extensions: 0 })

    // AND (control): on the same database, its own version told, the app starts
    const started = await boot(configPath, relay.url)
    try {
      await waitForStatus(`http://127.0.0.1:${started.port}/api/health`, 200, 30_000)
      expect((await left()).tables, 'after the start').toBeGreaterThan(0)
    } finally {
      await started.stop()
    }
  } finally {
    await asked.end()
    await direct.end()
    await ofFourteen.close()
    await cleanupTempConfigFile(configPath)
    await release()
  }
}

/** 006: the check an operator runs before an upgrade says what the start would say. */
async function expectOldPostgresToldByTheCheck(workerIndex: number): Promise<void> {
  const { relay, directUrl, release } = await relayedDatabase(workerIndex)
  const ofFourteen = await startDatabaseRelay(directUrl, POSTGRES_14)
  const configPath = await createTempConfigFile('name: old-postgres', 'yaml')
  const check = async (databaseUrl: string) => {
    const { exitCode, stdout, stderr } = await captureCliCommand(
      'migrate',
      [configPath, '--check'],
      { env: { DATABASE_URL: databaseUrl } }
    )
    return { exitCode, output: `${stdout}\n${stderr}` }
  }
  try {
    // The control first: on the same database, its own version told, the check says it is safe.
    const today = await check(relay.url)
    expect(today.exitCode, today.output).toBe(0)

    const refused = await check(ofFourteen.url)
    expect(refused.exitCode, refused.output).toBe(1)
    const said = refused.output.split('\n').filter((line) => line.includes('PostgreSQL 15'))
    expect(said, refused.output).toHaveLength(1)
    expect(said[0]).toContain('14.12')
  } finally {
    await ofFourteen.close()
    await cleanupTempConfigFile(configPath)
    await release()
  }
}

/** The retries double from 1 s to a 30 s ceiling, so a recovery lands within a minute of the database returning. */
const RECOVERY_BUDGET_MS = 90_000

test.describe('US-CLI-STARTING-SERVER-DEGRADED-DATABASE: Degraded Boot Without The Database', () => {
  test(
    'CLI-START-DEGRADED-001: With PostgreSQL refusing connections at boot, sovrium start stays up, prints its URL, and GET /api/health and /api/health?probe=db answer 503 degraded with checks.db error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A PostgreSQL database behind a relay that is not listening
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      await relay.refuse()
      const configPath = await createTempConfigFile('name: degraded-boot\nversion: 2.4.0', 'yaml')

      try {
        // WHEN: sovrium start boots against it
        const server = await boot(configPath, relay.url)

        try {
          // THEN: The process is alive and has printed its URL, marked degraded
          expect(server.child.exitCode, server.output()).toBeNull()
          expect(server.port, server.output()).toBeDefined()
          expect(server.output()).toContain('(degraded: database unreachable)')

          // AND: Both health routes answer 503 with the documented degraded body
          const health = await fetch(`http://127.0.0.1:${server.port}/api/health`)
          expect(health.status).toBe(503)
          expect(await health.json()).toEqual({
            status: 'degraded',
            version: '2.4.0',
            checks: { db: 'error' },
          })
          const probe = await fetch(`http://127.0.0.1:${server.port}/api/health?probe=db`)
          expect(probe.status).toBe(503)
          expect(await probe.json()).toEqual({
            status: 'degraded',
            version: '2.4.0',
            checks: { db: 'error' },
          })
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await release()
      }
    }
  )

  test(
    'CLI-START-DEGRADED-002: While degraded, an API route answers 503 SERVICE_UNAVAILABLE and a page answers a 503 HTML page, both with Retry-After',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A server holding its port because its database refuses connections
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      await relay.refuse()
      const configPath = await createTempConfigFile('name: degraded-routes', 'yaml')

      try {
        const server = await boot(configPath, relay.url)

        try {
          expect(server.port, server.output()).toBeDefined()

          // WHEN: A client asks an API route
          const api = await fetch(`http://127.0.0.1:${server.port}/api/tables/orders/records`)

          // THEN: It gets the service-unavailable envelope and a Retry-After
          expect(api.status).toBe(503)
          expect(api.headers.get('retry-after')).toBe('5')
          expect(await api.json()).toMatchObject({ success: false, code: 'SERVICE_UNAVAILABLE' })

          // AND: A page gets a short HTML page with the same header
          const page = await fetch(`http://127.0.0.1:${server.port}/`)
          expect(page.status).toBe(503)
          expect(page.headers.get('retry-after')).toBe('5')
          expect(page.headers.get('content-type')).toContain('text/html')
          expect(await page.text()).toContain('Temporarily unavailable')
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await release()
      }
    }
  )

  test(
    'CLI-START-DEGRADED-003: When the database becomes reachable, the same process completes its boot on the same port: /api/health answers 200 and ?probe=db reports db ok, with no restart',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A server holding its port because its database refuses connections
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      await relay.refuse()
      const configPath = await createTempConfigFile('name: degraded-recovery', 'yaml')

      try {
        const server = await boot(configPath, relay.url)

        try {
          expect(server.port, server.output()).toBeDefined()
          const health = `http://127.0.0.1:${server.port}/api/health`
          expect((await fetch(health)).status).toBe(503)

          // WHEN: The database comes back
          await relay.accept()

          // THEN: The same process, on the same port, turns healthy
          const recovered = await waitForStatus(health, 200, RECOVERY_BUDGET_MS)
          expect(await recovered.json()).toMatchObject({ status: 'ok' })
          expect(server.child.exitCode, server.output()).toBeNull()

          // AND: The readiness probe now reports the database
          const probe = await fetch(`${health}?probe=db`)
          expect(probe.status).toBe(200)
          expect(await probe.json()).toMatchObject({ status: 'ok', checks: { db: 'ok' } })

          // AND: The boot completed in place — one startup banner, after the degraded line
          const output = server.output()
          expect(output).toContain('database reachable; completing the boot')
          expect(output.indexOf('(degraded: database unreachable)')).toBeLessThan(
            output.indexOf('database reachable; completing the boot')
          )
        } finally {
          await server.stop()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await release()
      }
    }
  )

  test(
    'CLI-START-DEGRADED-004: An unsupported DATABASE_URL still exits 1 naming the scheme: only an unreachable database degrades',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DATABASE_URL whose scheme Sovrium does not support
      const configPath = await createTempConfigFile('name: degraded-control', 'yaml')
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-control-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-control-data-'))

      try {
        // WHEN: sovrium start boots against it
        const result = await captureCliCommand('start', [configPath], {
          env: {
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_BIND_HOST: '127.0.0.1',
            HOSTNAME: '',
            PORT: '0',
            DATABASE_URL: 'mysql://sovrium:secret@127.0.0.1:1/appdb',
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: join(dataDir, 'uploads'),
          },
        })

        // THEN: It refuses — a refusal is not an outage to wait out
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')
        expect(result.stdout + result.stderr).not.toContain('degraded: database unreachable')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-DEGRADED-005: on a PostgreSQL server older than 15, sovrium start exits 1 before it writes anything there, in one sentence naming the version found and the version needed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an empty database whose server says it is PostgreSQL 14.12
      // WHEN: sovrium start boots against it (in the helper)
      // THEN: it is refused, nothing is written, and the app starts there once the version is 15 or later
      await expectOldPostgresRefused(test.info().workerIndex)
    }
  )

  test(
    'CLI-START-DEGRADED-006: sovrium migrate --check on a PostgreSQL older than 15 says the upgrade is not safe, naming both versions',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a database of the app whose server says it is PostgreSQL 14.12
      // WHEN: the operator runs the check before she upgrades (in the helper)
      // THEN: it exits 1 with the version found and the version needed, and 0 on a server of today
      await expectOldPostgresToldByTheCheck(test.info().workerIndex)
    }
  )

  // ============================================================================
  // @regression test - the storyline in one run
  // ============================================================================

  test(
    'CLI-STARTING-SERVER-DEGRADED-DATABASE-REGRESSION: A boot without its database holds the port at 503 and completes in place when the database returns',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      await relay.refuse()
      const configPath = await createTempConfigFile('name: degraded-regression', 'yaml')

      try {
        const server = await boot(configPath, relay.url)

        try {
          await test.step('CLI-START-DEGRADED-001: the port is held and the health routes say degraded', async () => {
            expect(server.child.exitCode, server.output()).toBeNull()
            expect(server.port, server.output()).toBeDefined()
            const probe = await fetch(`http://127.0.0.1:${server.port}/api/health?probe=db`)
            expect(probe.status).toBe(503)
            expect(await probe.json()).toEqual({ status: 'degraded', checks: { db: 'error' } })
          })

          await test.step('CLI-START-DEGRADED-002: API routes and pages answer 503 with Retry-After', async () => {
            const api = await fetch(`http://127.0.0.1:${server.port}/api/tables/orders/records`)
            expect(api.status).toBe(503)
            expect(api.headers.get('retry-after')).toBe('5')
            const page = await fetch(`http://127.0.0.1:${server.port}/`)
            expect(page.status).toBe(503)
          })

          await test.step('CLI-START-DEGRADED-003: the database returns and the same process turns healthy', async () => {
            await relay.accept()
            const health = `http://127.0.0.1:${server.port}/api/health`
            await waitForStatus(health, 200, RECOVERY_BUDGET_MS)
            expect(server.child.exitCode, server.output()).toBeNull()
            const probe = await fetch(`${health}?probe=db`)
            expect(await probe.json()).toMatchObject({ status: 'ok', checks: { db: 'ok' } })
          })
        } finally {
          await server.stop()
        }

        await test.step('CLI-START-DEGRADED-004: an unsupported DATABASE_URL still refuses the boot', async () => {
          const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-regression-lock-'))
          const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-degraded-regression-data-'))
          try {
            const result = await captureCliCommand('start', [configPath], {
              env: {
                SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: dataDir,
                SOVRIUM_BIND_HOST: '127.0.0.1',
                HOSTNAME: '',
                PORT: '0',
                DATABASE_URL: 'mysql://sovrium:secret@127.0.0.1:1/appdb',
                STORAGE_PROVIDER: 'local',
                STORAGE_LOCAL_DIRECTORY: join(dataDir, 'uploads'),
              },
            })
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')
          } finally {
            await rm(lockDir, { recursive: true, force: true })
            await rm(dataDir, { recursive: true, force: true })
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await release()
      }

      // Re-boot: on an empty database of its own, whose server tells another version.
      await test.step('CLI-START-DEGRADED-005: an older PostgreSQL refuses the boot', async () => {
        await expectOldPostgresRefused(test.info().workerIndex)
      })

      await test.step('CLI-START-DEGRADED-006: the check before an upgrade says so too', async () => {
        await expectOldPostgresToldByTheCheck(test.info().workerIndex)
      })
    }
  )
})
