/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { readSamples, seriesSum, sleep } from './_load-answers'
import { LOAD_SERVER_ENV, LOAD_TIMEOUT_MS, loadAverage } from './_load-measure'
import { perfDialects, perfRecorder, type PerfDialect, type PerfRecord } from './_perf-record'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The timed variant of `automation-fanout`: how soon an automation run starts
 * after the write that triggers it, the bar of the promise (a run started
 * within 1 s of a one-row write, 5 s of a 100-row write, 60 s of a
 * 10,000-row write). Run by `bun run perf:check --timed --shape
 * automation-fanout`; the counts run of the shape is unchanged and still held.
 *
 * One table, `starts`, watched on create by one automation whose only step
 * ends the run, so a run's own work does not delay the next one's start. Three
 * writes, on a fresh server each time it is measured:
 *
 * - **1 row**: one `POST /records`;
 * - **100 rows**: one batch of 100;
 * - **10,000 rows**: ten batches of 1,000 (the batch ceiling), sent one after
 *   the other, as an import's would.
 *
 * **The clock.** A row's write is committed before its answer is sent, so the
 * answer's arrival is the commit as the client can see it, at most a few ms
 * late. Each run's start is its `started_at`, stamped by the server on the same
 * machine's clock. Per write: each run's start after the commit of the batch
 * that wrote its row, at p50, p95 and max (`start-after-commit-*`), and the last
 * run's start after the write's last commit (`last-start-after-last-commit`, the
 * figure the promise bounds). A run never started is counted
 * (`runs-not-started`) and its clock left out. All clocks are reported, never
 * held; the counts are the runs started and not started.
 */

const SIZES = [1, 100, 10_000] as const
const BATCH_CEILING = 1000

export const automationStartApp = {
  name: 'automation-start',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'starts',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  automations: [
    {
      name: 'start-stamp',
      trigger: { type: 'record' as const, table: 'starts', events: ['create' as const] },
      actions: [
        {
          name: 'started',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: { status: 'success' as const },
        },
      ],
    },
  ],
}

/** A database time read as epoch ms: a `Date`, epoch ms or s, or an ISO text. */
export const epochMs = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000
  const asNumber = Number(value)
  if (Number.isFinite(asNumber)) return asNumber > 1e12 ? asNumber : asNumber * 1000
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

const runsTable = (dialect: PerfDialect): string =>
  dialect === 'postgres' ? 'system.automation_runs' : 'system_automation_runs'

const percentileOf = (values: readonly number[], p: number): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null
}

/** Write `size` rows as `batches`; each batch's answer time, by its index. */
const writeRows = async (
  request: APIRequestContext,
  size: number
): Promise<{ readonly committedAt: readonly number[]; readonly statuses: readonly number[] }> => {
  const committedAt: number[] = []
  const statuses: number[] = []
  if (size === 1) {
    const response = await request.post('/api/tables/starts/records', {
      data: { fields: { reference: 'S1-0-0' } },
      timeout: LOAD_TIMEOUT_MS,
    })
    committedAt.push(Date.now())
    statuses.push(response.status())
    return { committedAt, statuses }
  }
  for (let batch = 0; batch * BATCH_CEILING < size; batch++) {
    const count = Math.min(BATCH_CEILING, size - batch * BATCH_CEILING)
    const response = await request.post('/api/tables/starts/records/batch', {
      data: {
        records: Array.from({ length: count }, (_, i) => ({
          fields: { reference: `S${String(size)}-${String(batch)}-${String(i)}` },
        })),
      },
      timeout: LOAD_TIMEOUT_MS,
    })
    committedAt.push(Date.now())
    statuses.push(response.status())
  }
  return { committedAt, statuses }
}

/** Wait until `runs` runs have ended and none works or waits, or `limitMs` passed. */
const drainRuns = async (page: Page, runs: number, limitMs: number): Promise<boolean> => {
  const until = performance.now() + limitMs
  while (performance.now() < until) {
    const samples = await readSamples(page)
    const ended = seriesSum(samples, 'automation_run_count_total') ?? 0
    const busy =
      (seriesSum(samples, 'automation_runs_active') ?? 0) +
      (seriesSum(samples, 'automation_runs_queued') ?? 0) +
      (seriesSum(samples, 'automation_background_in_flight') ?? 0)
    if (ended >= runs && busy === 0) return true
    await sleep(250)
  }
  return false
}

/** The runs of the write of `size` rows: each one's start, and its batch's index. */
const runsOf = async (
  executeQuery: (sql: string) => Promise<{ rows: unknown[] }>,
  dialect: PerfDialect,
  size: number
): Promise<readonly { readonly batch: number; readonly startedAt: number | null }[]> => {
  const { rows } = await executeQuery(`SELECT trigger_data, started_at FROM ${runsTable(dialect)}`)
  const pattern = new RegExp(`"S${String(size)}-(\\d+)-\\d+"`)
  return (rows as { trigger_data: unknown; started_at: unknown }[]).flatMap((row) => {
    const text =
      typeof row.trigger_data === 'string' ? row.trigger_data : JSON.stringify(row.trigger_data)
    const match = pattern.exec(text)
    return match === null ? [] : [{ batch: Number(match[1]), startedAt: epochMs(row.started_at) }]
  })
}

interface StartContext {
  readonly request: APIRequestContext
  readonly page: Page
  readonly executeQuery: (sql: string) => Promise<{ rows: unknown[] }>
  readonly dialect: PerfDialect
  readonly record: PerfRecord
}

const measureSize = async (
  { request, page, executeQuery, dialect, record }: StartContext,
  size: number,
  runsBefore: number
): Promise<number> => {
  const scenario = `start-latency-${String(size)}-rows`
  record(scenario, 'loadavg-start', loadAverage())
  const { committedAt, statuses } = await writeRows(request, size)
  record(scenario, 'write-answers-not-2xx', statuses.filter((s) => s < 200 || s > 299).length)
  const drained = await drainRuns(page, runsBefore + size, Math.max(120_000, size * 60))
  record(scenario, 'drained', drained ? 1 : 0)
  const runs = await runsOf(executeQuery, dialect, size)
  const started = runs.flatMap((run) =>
    run.startedAt === null ? [] : [{ ...run, startedAt: run.startedAt }]
  )
  record(scenario, 'runs', runs.length)
  record(scenario, 'runs-not-started', size - started.length)
  const afterCommit = started.flatMap((run) => {
    const commit = committedAt[run.batch]
    return commit === undefined ? [] : [run.startedAt - commit]
  })
  record(scenario, 'start-after-commit-p50', percentileOf(afterCommit, 50), 'ms')
  record(scenario, 'start-after-commit-p95', percentileOf(afterCommit, 95), 'ms')
  record(scenario, 'start-after-commit-max', percentileOf(afterCommit, 100), 'ms')
  const lastCommit = committedAt.at(-1)
  const lastStart = started.length === 0 ? null : Math.max(...started.map((r) => r.startedAt))
  record(
    scenario,
    'last-start-after-last-commit',
    lastCommit === undefined || lastStart === null ? null : lastStart - lastCommit,
    'ms'
  )
  record(scenario, 'loadavg-end', loadAverage())
  return runsBefore + size
}

/** Declare the start-latency tests, one per engine. */
export const defineStartLatency = (shape: string): void => {
  for (const dialect of perfDialects()) {
    test(
      `PERF-AUTOMATION-START-${dialect.toUpperCase()}: a run's start after its write's commit`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, page },
        testInfo
      ) => {
        test.setTimeout(1_800_000)
        const record = perfRecorder(testInfo, shape, dialect)
        await startServerWithSchema(automationStartApp, {
          databaseEngine: dialect,
          env: { ...LOAD_SERVER_ENV },
        })
        await createAuthenticatedAdmin()
        const context = { request, page, executeQuery, dialect, record }
        let runs = 0
        for (const size of SIZES) runs = await measureSize(context, size, runs)
        expect(runs).toBe(SIZES.reduce((sum, size) => sum + size, 0))
      }
    )
  }
}
