/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Several engine PROCESSES over ONE PostgreSQL database (ADR-065 D8).
 *
 * The rest of the harness boots one server per test, so it can never observe
 * what only exists between processes: a run claimed once when two processes
 * race for it, a budget counted against one database by two writers, a session
 * minted by one process and honoured by another. This fixture boots N spawned
 * children of the same app (from source by default, or the compiled binary when
 * `SOVRIUM_E2E_BINARY` names a fresh one, the same rule as every spawned
 * server: `./spawn-sovrium`) on one database of the test's own.
 *
 * ## What it guarantees
 *
 * - **Separate address spaces.** Each process is a `spawn`ed child, never the
 *   in-process server: in-process boots share the worker's module state, which
 *   is exactly the sharing a two-process spec exists to rule out.
 * - **One database, one per test.** The test's PostgreSQL database is cloned
 *   from the suite template (or reused when `executeQuery` already provisioned
 *   one), recorded on `testInfo` so `executeQuery` reads the same rows, and
 *   dropped at teardown when this fixture created it.
 * - **Ordered boot.** Process `i + 1` is spawned only after process `i` answered
 *   `/api/health`, so the boot-time migrations of the first never race the
 *   second's.
 * - **Own port, own PID, own lock and data directories.** Each child binds port
 *   0, gets its own `SOVRIUM_LOCK_DIR` and `SOVRIUM_DATA_DIR` (both data dirs
 *   carry the suite's one encryption key, as two hosts of one deployment
 *   would), and is stopped or crashed BY ITS PID. Never a pattern kill.
 * - **PostgreSQL only.** A SQLite URL, a missing container or an unknown scheme
 *   is refused before anything is spawned (`postgresOnlyRefusal`).
 *
 * ## What it costs
 *
 * Every test boots the app N times (about 1.3 s per boot from source on an idle
 * machine, more under a loaded sweep). Reach for it only when the assertion
 * is about two processes; everything else stays on `startServerWithSchema`.
 * When to use it: `docs/architecture/testing-strategy/21-multi-process-and-reload-fixtures.md`.
 *
 * ## Roles (ADR-065)
 *
 * Every process here does all the work of an engine: the roles ADR-065 describes are not
 * something this fixture sets. What one process needs of its own goes through
 * `processes[i].env`.
 */

import { test as base } from '@/specs/fixtures'
import { applyHarnessAuthPolicy } from './auth-policy'
import { spawnEngineProcess, type EngineProcess } from './engine-process'
import { postgresOnlyRefusal } from './process-group-core'
import { generateTestDatabaseName, getTemplateManager, type AdminBootstrapOptions } from './server'
import type { ServerRuntime } from './spawn-sovrium'
import type { AppEncoded } from '@/domain/models/app'
import type { TestInfo } from '@playwright/test'

export type { EngineProcess } from './engine-process'

/** A started group. */
export interface ProcessGroup {
  /** The processes booted so far, in boot order; `addProcess` appends. */
  readonly processes: readonly EngineProcess[]
  /** The database every process shares; the same one `executeQuery` reads. */
  readonly databaseUrl: string
  /**
   * Boot one more process on the same database, once the call is made (after a
   * `crash()`, say: "the next boot starts what the crashed one had queued").
   */
  readonly addProcess: (spec?: ProcessSpec) => Promise<EngineProcess>
}

/** Per-process settings, by boot order. */
export interface ProcessSpec {
  /** Merged over the group's `env` for this process only (a role, a port pin…). */
  readonly env?: Readonly<Record<string, string>>
  /**
   * This process's config, in place of the group's: two processes on two
   * configurations over one database, as during a rolling deploy.
   */
  readonly app?: AppEncoded
}

export interface ProcessGroupOptions {
  /** How many processes. Default 2. Ignored when `processes` is given. */
  readonly count?: number
  /** One entry per process, in boot order. */
  readonly processes?: readonly ProcessSpec[]
  /** Environment for every process. `DATABASE_URL` is refused: the group owns it. */
  readonly env?: Readonly<Record<string, string>>
  /** Seeds the first admin on the FIRST process's boot only. */
  readonly adminBootstrap?: AdminBootstrapOptions
  /** The harness sign-up policy, as `startServerWithSchema`'s `authPolicy`. */
  readonly authPolicy?: 'harness' | 'engine'
  /** MinIO and the AI mock, both on by default like every spawned server. */
  readonly useStorage?: boolean
  readonly useAi?: boolean
  /** Boot budget per process, in 100 ms attempts. */
  readonly serverStartMaxAttempts?: number
  /** Overrides the test's `serverRuntime` pin for these processes. */
  readonly runtime?: ServerRuntime
}

const PROCESS_NAMES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Read the test-scoped bookkeeping the other fixtures leave on `testInfo`. */
const testInfoField = (testInfo: TestInfo, key: string): unknown =>
  (testInfo as unknown as Record<string, unknown>)[key]

const setTestInfoField = (testInfo: TestInfo, key: string, value: unknown): void => {
  ;(testInfo as unknown as Record<string, unknown>)[key] = value
}

/** The URL of an existing database on the suite's container. */
const databaseUrlFor = (name: string): string | undefined => {
  const container = process.env.TEST_DATABASE_CONTAINER_URL
  if (container === undefined) return undefined
  const url = new URL(container)
  url.pathname = `/${name}`
  return url.toString()
}

/**
 * Boot the group, registering every teardown in `cleanups` as soon as the thing
 * it undoes exists, so a boot that fails half-way still leaves nothing behind.
 */
async function bootProcessGroup(
  app: AppEncoded,
  options: ProcessGroupOptions,
  context: {
    readonly testInfo: TestInfo
    readonly serverRuntime: ServerRuntime
    readonly cleanups: (() => Promise<void>)[]
  }
): Promise<ProcessGroup> {
  const { testInfo, serverRuntime, cleanups } = context
  if (options.env?.['DATABASE_URL'] !== undefined) {
    throw new Error('startProcessGroup owns DATABASE_URL; do not pass it in `env`.')
  }
  if (testInfoField(testInfo, '_databaseEngine') === 'sqlite') {
    throw new Error(postgresOnlyRefusal('sqlite:') ?? 'A process group refuses SQLite.')
  }

  // Reuse the database `executeQuery` (or an earlier group) already provisioned
  // for this test, so seeding before the boot reads and writes the same rows.
  const recorded = testInfoField(testInfo, '_testDatabaseName')
  const existing = typeof recorded === 'string' ? databaseUrlFor(recorded) : undefined
  const refusalBeforeProvisioning = postgresOnlyRefusal(
    existing ?? process.env.TEST_DATABASE_CONTAINER_URL
  )
  if (refusalBeforeProvisioning !== undefined) throw new Error(refusalBeforeProvisioning)

  const databaseUrl = await (async (): Promise<string> => {
    if (existing !== undefined) return existing
    const templateManager = await getTemplateManager()
    const name = generateTestDatabaseName(testInfo)
    const url = await templateManager.duplicateTemplate(name)
    setTestInfoField(testInfo, '_testDatabaseName', name)
    cleanups.push(() => templateManager.dropTestDatabase(name))
    return url
  })()

  const specs: readonly ProcessSpec[] =
    options.processes ?? Array.from({ length: options.count ?? 2 }, () => ({}))
  if (specs.length < 2 || specs.length > PROCESS_NAMES.length) {
    throw new Error(
      `A process group boots 2 to ${PROCESS_NAMES.length} processes, not ${specs.length}.`
    )
  }

  const processes: EngineProcess[] = []

  const startOne = async (spec: ProcessSpec): Promise<EngineProcess> => {
    const index = processes.length
    if (index >= PROCESS_NAMES.length) {
      throw new Error(`A process group holds at most ${PROCESS_NAMES.length} processes.`)
    }
    const engine = await spawnEngineProcess({
      app: applyHarnessAuthPolicy(spec.app ?? app, options.authPolicy),
      databaseUrl,
      name: PROCESS_NAMES[index] ?? String(index),
      attachmentPrefix: 'process',
      adminBootstrap: index === 0 ? options.adminBootstrap : undefined,
      env: { ...options.env, ...spec.env },
      useStorage: options.useStorage,
      useAi: options.useAi,
      serverStartMaxAttempts: options.serverStartMaxAttempts,
      runtime: options.runtime ?? serverRuntime,
      testInfo,
      cleanups,
    })
    processes.push(engine)
    return engine
  }

  // Sequential on purpose: process i+1 boots only once process i is healthy.
  for (const spec of specs) {
    await startOne(spec)
  }

  return { processes, databaseUrl, addProcess: (spec) => startOne(spec ?? {}) }
}

/**
 * `test` with `startProcessGroup`. Import it instead of the suite's `test` in a
 * file that needs several processes; `expect` still comes from
 * `@/specs/fixtures`.
 *
 * @example
 * ```typescript
 * import { expect } from '@/specs/fixtures'
 * import { test } from '@/specs/fixtures/process-group'
 * import { eventually } from '@/specs/fixtures/process-group-core'
 *
 * test('B reads what A wrote', async ({ startProcessGroup, request }) => {
 *   const { processes: [a, b] } = await startProcessGroup(app)
 *   await request.post(`${a!.url}/api/tables/1/records`, { data: { fields: { title: 'x' } } })
 *   await eventually(() => request.get(`${b!.url}/api/tables/1/records`).then((r) => r.json()), {
 *     description: 'B lists the record A created',
 *     until: (body) => body.records.length === 1,
 *   })
 * })
 * ```
 */
export const test = base.extend<{
  readonly startProcessGroup: (
    app: AppEncoded,
    options?: ProcessGroupOptions
  ) => Promise<ProcessGroup>
}>({
  startProcessGroup: async ({ serverRuntime }, use, testInfo) => {
    const cleanups: (() => Promise<void>)[] = []
    await use((app, options) =>
      bootProcessGroup(app, options ?? {}, { testInfo, serverRuntime, cleanups })
    )
    // Reverse order: processes stop before their data dirs and the database go.
    for (const cleanup of cleanups.toReversed()) {
      await cleanup().catch((error: unknown) => {
        console.warn(`[e2e-fixture] process group teardown: ${String(error)}`)
      })
    }
  },
})
