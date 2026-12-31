/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { LOAD_METRICS_TOKEN, LOAD_SERVER_ENV, LOAD_TIMEOUT_MS } from './_load-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import type { APIRequestContext } from '@playwright/test'

/**
 * Performance check, shape `automation-run-bar`: the statements a run's own
 * bookkeeping costs, held at the bar the decisions set (DEC-1777 C, amended by
 * DEC-1780 point 8 (f), kept by DEC-1787 point 4).
 *
 * The bar, per run: 4 statements for a run admitted at once (its visible
 * start, its end, its steps, the records it touched); 1 more when it had to
 * queue (its `queued` row becomes `running`); at `concurrency.limit: 1` on
 * PostgreSQL 2 more (the per-automation lock and the slot claim), so 6 admitted
 * at once and 7 queued. `automation-fanout` holds none of it: its per-run
 * statements include its steps' own writes and moved between identical
 * PostgreSQL runs under its concurrency, so they are reported there.
 *
 * Here the measured runs do nothing that costs a statement: each stops at its
 * first step (a filter), so it ends `skipped`, and the statements counted are
 * the run's bookkeeping alone (`automation_runs_db_statements_total` over
 * `automation_run_count_total`, status `skipped`, per 100 runs so the
 * average is held as an integer). Two automations watch two tables:
 * `default-limit` (no `concurrency`, so the default limit of 5) and `limit-one`
 * (`concurrency.limit: 1`). For each:
 *
 * - `admitted`: one record at a time, each run drained before the next write,
 *   so every run finds a free slot. A first run warms the server and is not
 *   counted.
 * - `queued`: the automation's slots are first taken by blocker runs (a record
 *   marked `hold`, whose run passes the filter and waits in a delay step), then
 *   records are written, each in its own request and all at once; every one of
 *   their runs must queue (`queued-at-write`, asserted), and is counted once
 *   the blockers end. The
 *   blockers end `success`, so their own statements are not in the figure.
 *
 * A queued run whose claim replaces a stalled one is not measured: a blocker
 * is alive and well inside its hold for the whole wait.
 *
 * Opt-in and held (`PERF_OPT_IN_SHAPES`): run it with
 * `bun run perf:check --counts --shape automation-run-bar --dialects sqlite,postgres --wait`.
 */

const SHAPE = 'automation-run-bar'

/** Runs counted per measurement. */
const RUNS = 20

/** The default concurrency limit (`concurrency-limit.ts`): that many blockers fill it. */
const DEFAULT_LIMIT = 5

/** How long a blocker holds its slot: long past the writes that queue behind it. */
const HOLD = '3s'

const watching = (name: string, table: string, concurrency?: { readonly limit: number }) => ({
  name,
  trigger: { type: 'record' as const, table, events: ['create' as const] },
  ...(concurrency === undefined ? {} : { concurrency }),
  actions: [
    {
      name: 'onlyHeld',
      type: 'filter' as const,
      operator: 'continue' as const,
      props: {
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.hold}}',
              operator: 'equals' as const,
              value: 'yes',
            },
          ],
        },
        onFalse: 'stop' as const,
      },
    },
    {
      // A delay runs inside the run's own fiber and writes nothing: the run keeps its slot.
      name: 'holdTheSlot',
      type: 'delay' as const,
      operator: 'wait' as const,
      props: { duration: HOLD },
    },
  ],
})

const table = (id: number, name: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'hold', type: 'single-line-text' as const },
  ],
})

const CASES = [
  { scenario: 'default-limit', table: 'tickets', blockers: DEFAULT_LIMIT },
  { scenario: 'limit-one', table: 'jobs', blockers: 1 },
] as const

export const automationRunBarApp = {
  name: 'automation-run-bar',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [table(1, 'tickets'), table(2, 'jobs')],
  automations: [watching('default-limit', 'tickets'), watching('limit-one', 'jobs', { limit: 1 })],
}

type Series = ReadonlyMap<string, number>

/** Every sample of the metrics page, keyed `name{labels}` as written. */
const readMetrics = async (request: APIRequestContext): Promise<Series> => {
  const response = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${LOAD_METRICS_TOKEN}` },
    timeout: LOAD_TIMEOUT_MS,
  })
  expect(response.status(), 'the metrics endpoint answers').toBe(200)
  const samples = new Map<string, number>()
  for (const line of (await response.text()).split('\n')) {
    const match = /^([a-z_:]+)(\{[^}]*\})?\s+([0-9.eE+-]+|NaN)$/.exec(line.trim())
    if (match === null) continue
    const [, name = '', labels = '', raw = '0'] = match
    samples.set(`${name}${labels}`, Number(raw))
  }
  return samples
}

/** The sum of a family's samples whose labels include every `label="value"` given. */
const sumOf = (series: Series, name: string, ...labels: readonly string[]): number =>
  [...series].reduce((sum, [key, value]) => {
    const keyName = key.split('{')[0]
    return keyName === name && labels.every((label) => key.includes(label)) ? sum + value : sum
  }, 0)

const busy = (series: Series): boolean =>
  sumOf(series, 'automation_runs_active') +
    sumOf(series, 'automation_runs_queued') +
    sumOf(series, 'automation_background_in_flight') >
  0

/** Wait until `runs` runs have ended in all, and nothing works, waits or finishes in the background. */
const drain = async (request: APIRequestContext, runs: number): Promise<Series> => {
  const until = performance.now() + LOAD_TIMEOUT_MS
  for (;;) {
    const series = await readMetrics(request)
    if (sumOf(series, 'automation_run_count_total') >= runs && !busy(series)) return series
    if (performance.now() > until) return series
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/**
 * Wait (at most `withinMs`) until the gauge `name` of `automation` reads
 * `count`, and return the last reading: the blockers' runs active, or the
 * runs queued behind them.
 */
const gaugeReaches = async (
  request: APIRequestContext,
  gauge: {
    readonly name: string
    readonly automation: string
    readonly count: number
    readonly withinMs: number
  }
): Promise<number> => {
  const { name, automation, count, withinMs } = gauge
  const until = performance.now() + withinMs
  for (;;) {
    const value = sumOf(await readMetrics(request), name, `automation="${automation}"`)
    if (value >= count || performance.now() > until) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The runs ended `skipped` between two readings, and their own statements. */
const skippedDelta = (
  before: Series,
  after: Series
): { readonly runs: number; readonly statements: number } => ({
  runs:
    sumOf(after, 'automation_run_count_total', 'status="skipped"') -
    sumOf(before, 'automation_run_count_total', 'status="skipped"'),
  statements:
    sumOf(after, 'automation_runs_db_statements_total', 'status="skipped"') -
    sumOf(before, 'automation_runs_db_statements_total', 'status="skipped"'),
})

/** Per 100, rounded: an average held as an integer. */
const per100 = (amount: number, over: number): number | null =>
  over === 0 ? null : Math.round((amount * 100) / over)

for (const dialect of perfMode() === 'counts' ? perfDialects() : []) {
  test.describe(`PERF automation-run-bar [${dialect}]`, () => {
    test(
      `PERF-AUTOMATION-RUN-BAR-${dialect.toUpperCase()}: a run's bookkeeping, admitted at once and queued`,
      { tag: ['@perf'] },
      async ({ startServerWithSchema, createAuthenticatedAdmin, request }, testInfo) => {
        test.setTimeout(900_000)
        const record = perfRecorder(testInfo, SHAPE, dialect)
        await startServerWithSchema(automationRunBarApp, {
          databaseEngine: dialect,
          env: { ...LOAD_SERVER_ENV },
        })
        await createAuthenticatedAdmin()

        let ended = 0
        const create = async (tableName: string, reference: string, hold: string) => {
          const response = await request.post(`/api/tables/${tableName}/records`, {
            data: { fields: { reference, hold } },
            timeout: LOAD_TIMEOUT_MS,
          })
          expect(response.status(), await response.text()).toBe(201)
        }

        for (const { scenario, table: tableName, blockers } of CASES) {
          // A first run warms the server (definition read, statement caches): not counted.
          await create(tableName, `${scenario}-warm`, 'no')
          ended += 1
          const warm = await drain(request, ended)

          // Admitted at once: one run at a time, each drained before the next write.
          for (let i = 0; i < RUNS; i++) {
            await create(tableName, `${scenario}-at-once-${String(i + 1)}`, 'no')
            ended += 1
            await drain(request, ended)
          }
          const admitted = skippedDelta(warm, await drain(request, ended))
          expect(admitted.runs, `${scenario}: every run admitted at once was counted`).toBe(RUNS)
          record(
            scenario,
            'sql-statements-per-100-runs-admitted',
            per100(admitted.statements, admitted.runs),
            'per-100'
          )

          // Queued: the slots taken by blockers, then writes whose runs must wait.
          const beforeQueued = await readMetrics(request)
          for (let b = 0; b < blockers; b++)
            await create(tableName, `${scenario}-blocker-${String(b + 1)}`, 'yes')
          const held = await gaugeReaches(request, {
            name: 'automation_runs_active_by_name',
            automation: scenario,
            count: blockers,
            withinMs: LOAD_TIMEOUT_MS,
          })
          expect(held, `${scenario}: the blockers hold every slot`).toBe(blockers)
          // Each record its own request, all at once: a batch's events are dispatched
          // one after the other, so only its first run would queue.
          await Promise.all(
            Array.from({ length: RUNS }, (_, i) =>
              create(tableName, `${scenario}-queued-${String(i + 1)}`, 'no')
            )
          )
          // Within a second: the blockers hold their slots for three.
          const queuedAtWrite = await gaugeReaches(request, {
            name: 'automation_runs_queued_by_name',
            automation: scenario,
            count: RUNS,
            withinMs: 1000,
          })
          record(scenario, 'queued-at-write', queuedAtWrite)
          expect(queuedAtWrite, `${scenario}: every run written behind the blockers queued`).toBe(
            RUNS
          )
          ended += blockers + RUNS
          const queued = skippedDelta(beforeQueued, await drain(request, ended))
          expect(queued.runs, `${scenario}: every queued run was counted`).toBe(RUNS)
          record(
            scenario,
            'sql-statements-per-100-runs-queued',
            per100(queued.statements, queued.runs),
            'per-100'
          )
        }
      }
    )
  })
}
