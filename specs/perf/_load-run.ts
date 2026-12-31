/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frame every `load-*` shape shares: one test per engine and size, which
 * boots the workspace (`shapes/load-workspace.ts`), seeds it, times both, and
 * hands the body a recorder whose scenario names carry the size
 * (`projects-list@10000`).
 *
 * A size the engine cannot serve is a finding, not a broken run: a boot or a
 * seed that fails is recorded as `boot-error` / `seed-error` and the test
 * stops there, passing, so the next size and the report still run. A body
 * that throws is recorded as `shape body-error` in the same way.
 */

import { test } from '@/specs/fixtures'
import {
  LOAD_SERVER_ENV,
  LoadGateRefused,
  installLongTaskProbe,
  loadGateWaitMs,
  loadApi,
  loadAverage,
  measureApiCall,
  type LoadApi,
} from './_load-measure'
import { perfDialects, perfRecorder, type PerfDialect, type PerfRecord } from './_perf-record'
import {
  loadScales,
  workspaceApp,
  workspaceSeed,
  type WorkspaceOptions,
} from './shapes/load-workspace'
import type { APIResponse } from '@playwright/test'

/** A recorder that adds `@<size>` to every scenario name. */
const scaled = (record: PerfRecord, scale: number): PerfRecord =>
  Object.assign(
    (scenario: string, metric: string, value: number | null, unit?: Parameters<PerfRecord>[3]) =>
      record(`${scenario}@${scale}`, metric, value, unit),
    { requests: record.requests }
  )

type AllFixtures = Parameters<Parameters<typeof test>[2]>[0]
type Fixtures = Pick<
  AllFixtures,
  | 'page'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
>

/**
 * Give PostgreSQL the planner statistics a real instance has by the time
 * anyone reads it, before the first measurement.
 *
 * WHY. The seed lands in seconds and the body measures at once, so without this
 * PostgreSQL would plan every read over tables it had never analysed: every estimate
 * reads `rows=1`, and the planner chooses nested loops that read thousands of index
 * entries per outer row, many times slower. The engine never analyses; PostgreSQL's
 * autovacuum does, within its one-minute naptime of a bulk write. So an unanalysed run
 * would measure the first minute after an import, and only at the sizes whose seed
 * finishes inside that minute. `ANALYZE` here is what autovacuum would have done,
 * without the wait.
 *
 * SQLite is left alone on purpose: the engine never runs `ANALYZE` or
 * `PRAGMA optimize` there, so an instance has no statistics either, and the
 * rig measures what it sees.
 */
export const settleStatistics = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: PerfDialect,
  record: PerfRecord,
  scenario = 'boot'
): Promise<void> => {
  if (dialect !== 'postgres') return
  const started = performance.now()
  // Statistics only: no row moves, so no write notice is owed to the server.
  await executeQuery('ANALYZE', [], { announce: false })
  record(scenario, 'analyze-ms', Math.round(performance.now() - started), 'ms')
}

/**
 * `DATABASE_POOL_MAX` for every load server of the run (`--pool-max` of
 * `perf:check`): the burst at 16 and 24 connections beside the default, a
 * figure for the larger-default lever. Unset, the server keeps its default.
 */
export const LOAD_POOL_MAX_ENV = 'SOVRIUM_PERF_POOL_MAX'

/** The run's `DATABASE_POOL_MAX`, or undefined for the server's default. */
export const loadPoolMax = (
  raw: string | undefined = process.env[LOAD_POOL_MAX_ENV]
): number | undefined => {
  const value = Number((raw ?? '').trim())
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** The environment a load server boots with: the rig's, the run's pool size, the shape's own. */
export const loadServerEnv = (shapeEnv: Record<string, string> = {}): Record<string, string> => {
  const poolMax = loadPoolMax()
  return {
    ...LOAD_SERVER_ENV,
    ...(poolMax === undefined ? {} : { DATABASE_POOL_MAX: String(poolMax) }),
    ...shapeEnv,
  }
}

export interface LoadContext {
  readonly fixtures: Fixtures
  readonly record: PerfRecord
  readonly scale: number
  readonly dialect: PerfDialect
  /** The environment the server booted with, for a shape that restarts it (`_load-people.ts`). */
  readonly serverEnv: Readonly<Record<string, string>>
  /** The page's request context, with the load timeout on every call. */
  readonly api: LoadApi
  /** One API call measured from a quiet server, with the server's own time (`measureApiCall`). */
  readonly measure: (
    scenario: string,
    call: () => Promise<APIResponse>,
    suffix?: string
  ) => Promise<APIResponse | undefined>
}

export const loadShape = (
  shape: string,
  options: WorkspaceOptions,
  body: (context: LoadContext) => Promise<void>,
  extra: {
    readonly env?: Record<string, string>
    /** The shape's own sizes, when `SOVRIUM_PERF_LOAD_SCALES` names none. */
    readonly scales?: readonly number[]
  } = {}
): void => {
  for (const dialect of perfDialects()) {
    for (const scale of loadScales(extra.scales)) {
      test(
        `PERF-${shape.toUpperCase()}-${dialect.toUpperCase()}-${scale}`,
        { tag: ['@perf'] },
        async (
          {
            page,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
          },
          testInfo
        ) => {
          const fixtures = {
            page,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
          }
          // An hour of work, plus the longest a window may wait for the load gate: a
          // wait longer than the test's own budget would kill the test.
          test.setTimeout(3_600_000 + loadGateWaitMs())
          const base = perfRecorder(testInfo, shape, dialect)
          const record = scaled(base, scale)
          record('boot', 'loadavg-start', loadAverage())
          const serverEnv = loadServerEnv(extra.env)
          // The pool the run asked for, or a mark that the server kept its default.
          const poolMax = loadPoolMax()
          if (poolMax === undefined) record('boot', 'db-pool-max-default', 1)
          else record('boot', 'db-pool-max', poolMax)
          const bootStart = performance.now()
          try {
            await fixtures.startServerWithSchema(workspaceApp(options), {
              databaseEngine: dialect,
              env: serverEnv,
              serverStartMaxAttempts: 1200,
            })
          } catch (error) {
            record('boot', 'boot-error', 1)
            console.log(`perf ${shape} ${dialect} ${scale} boot: ${String(error).slice(-2500)}`)
            return
          }
          record('boot', 'boot-ms', Math.round(performance.now() - bootStart), 'ms')
          const seedStart = performance.now()
          try {
            for (const statement of workspaceSeed(scale)) await fixtures.executeQuery(statement)
          } catch (error) {
            record('boot', 'seed-error', 1)
            console.log(`perf ${shape} ${dialect} ${scale} seed: ${String(error).slice(0, 600)}`)
            return
          }
          record('boot', 'seed-ms', Math.round(performance.now() - seedStart), 'ms')
          await settleStatistics(fixtures.executeQuery, dialect, record)
          await installLongTaskProbe(fixtures.page)
          const api = loadApi(fixtures.page)
          const measure = (scenario: string, call: () => Promise<APIResponse>, suffix = '') =>
            measureApiCall(scenario, call, record, { suffix, page: fixtures.page })
          // A scenario that throws past its own guards is recorded, and the
          // test still passes, so the next size and the report still run.
          try {
            await body({ fixtures, record, scale, dialect, serverEnv, api, measure })
          } catch (error) {
            // A window the load gate refused is recorded where it was refused, not as a rig failure.
            if (error instanceof LoadGateRefused) {
              console.log(error.message)
              record('shape', 'load-gate-refused', 1)
              return
            }
            record('shape', 'body-error', 1)
            console.log(`perf ${shape} ${dialect} ${scale} body: ${String(error).slice(0, 1200)}`)
          }
          record('shape', 'loadavg-end', loadAverage())
        }
      )
    }
  }
}
