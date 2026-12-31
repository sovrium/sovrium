/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, type ExecuteQueryFn } from '@/specs/fixtures'
import { defineStartLatency } from './_automation-start'
import { LOAD_METRICS_TOKEN, LOAD_SERVER_ENV, LOAD_TIMEOUT_MS, loadAverage } from './_load-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import type { APIRequestContext } from '@playwright/test'

/**
 * Performance check, shape `automation-fanout`: what the automations of a
 * table cost outside any request (ADR-073 D9;
 * `docs/architecture/patterns/measuring-work-outside-a-request.md` §5).
 *
 * One table, `orders`, is watched on create and update by three record
 * automations, declared in this order:
 *
 * - `screen-urgent` stops at its first step unless the order is urgent, so
 *   its run ends `skipped` on four orders in five;
 * - `log-order` writes one row of `fanout_log` (the order and its status),
 *   so the log's own ids give each record's order of writes;
 * - `hold-order` waits one second, so runs are still working when the next
 *   write's arrive: what overlaps is visible as a count.
 *
 * **Batch** (first, on a fresh server, so the peak is the batch's own): one
 * batch create of 10 orders. `runs-active-peak`, the most runs working at
 * once, must be at least 2: a batch's records overlap.
 *
 * **Fan-out**: 50 orders created, then each updated once, 100 writes, each
 * its own request, sent ten at a time. After the drain (no run working,
 * waiting or finishing in the background), from the server's own metrics,
 * taken as the difference over the fan-out:
 *
 * | Metric | Unit | Held | What it counts |
 * |---|---|---|---|
 * | `runs-<status>` | count | asserted exactly | runs ended with that status (300 in all, 80 `skipped`) |
 * | `sql-statements-per-100-runs-success`, `-skipped` | per-100 | reported | statements of runs ended with that status, per 100 runs (a total over 100 runs: 580 is 5.8 a run) (the bar ruled for bookkeeping: 4 a run); not held, PostgreSQL's figure moves between identical runs |
 * | `sql-statements-dispatch-per-event` | per-100 | ceiling | statements of each record event outside its runs, per 100 events |
 * | `definition-reads-engine-per-100-runs` | per-100 | reported (PostgreSQL only) | the engine's reads of the automation definitions table, per 100 runs: the table's scans minus the foreign-key probes below |
 * | `definition-fk-probes-per-100-runs` | per-100 | reported (PostgreSQL only) | PostgreSQL's own foreign-key check of each row inserted into a table whose foreign key references the definitions (`automation_runs` here, read from `pg_constraint`), one index probe each: 100 per 100 runs is the floor, not a missed memo |
 * | `gauges-not-zero-after-drain` | count | asserted 0 | `automation_runs_active`, `_queued`, `automation_background_in_flight`, `db_write_waiting`, `db_sqlite_gate_waiting`, `automation_code_step_workers` |
 * | `records-out-of-order` | count | asserted 0 | orders whose update was logged before their create |
 * | `drain-ms`, `loadavg` | ms / count | reported | how long the drain took, the machine's load |
 *
 * Driven by `bun run perf:check --shape automation-fanout`; tagged `@perf`.
 * With `--timed` the shape measures instead how soon a run starts after its
 * write's commit, for 1, 100 and 10,000 rows (`_automation-start.ts`); the
 * counts above are a counts run's only.
 */

const SHAPE = 'automation-fanout'
const ORDERS = 50
const BATCH = 10
const IN_FLIGHT = 10
const AUTOMATIONS = 3
/** One order in five is urgent: its `screen-urgent` run completes, the four others' are skipped. */
const isUrgent = (index: number): boolean => index % 5 === 0

const automation = (name: string, actions: readonly unknown[]) => ({
  name,
  trigger: {
    type: 'record' as const,
    table: 'orders',
    events: ['create' as const, 'update' as const],
  },
  actions,
})

export const automationFanoutApp = {
  name: 'automation-fanout',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'priority', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'fanout_log',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    automation('screen-urgent', [
      {
        name: 'onlyUrgent',
        type: 'filter' as const,
        operator: 'continue' as const,
        props: {
          condition: {
            conditions: [
              {
                field: '{{trigger.data.record.priority}}',
                operator: 'equals' as const,
                value: 'urgent',
              },
            ],
          },
          onFalse: 'stop' as const,
        },
      },
      {
        name: 'screened',
        type: 'flow' as const,
        operator: 'stop' as const,
        props: { status: 'success' as const },
      },
    ]),
    automation('log-order', [
      {
        name: 'logged',
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'fanout_log',
          data: {
            reference: '{{trigger.data.record.reference}}',
            status: '{{trigger.data.record.status}}',
          },
        },
      },
    ]),
    automation('hold-order', [
      {
        name: 'held',
        type: 'delay' as const,
        operator: 'wait' as const,
        props: { duration: '1s' },
      },
    ]),
  ],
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

const GAUGES_AT_REST = [
  'automation_runs_active',
  'automation_runs_queued',
  'automation_background_in_flight',
  'db_write_waiting',
  'db_sqlite_gate_waiting',
  'automation_code_step_workers',
] as const

const busy = (series: Series): boolean =>
  sumOf(series, 'automation_runs_active') +
    sumOf(series, 'automation_runs_queued') +
    sumOf(series, 'automation_background_in_flight') >
  0

/** Wait until `runs` runs have ended and nothing works, waits or finishes in the background. */
const drain = async (request: APIRequestContext, runs: number): Promise<Series> => {
  const until = performance.now() + LOAD_TIMEOUT_MS
  for (;;) {
    const series = await readMetrics(request)
    if (sumOf(series, 'automation_run_count_total') >= runs && !busy(series)) return series
    if (performance.now() > until) return series
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/** Per 100, rounded: an average held as an integer. */
const per100 = (amount: number, over: number): number | null =>
  over === 0 ? null : Math.round((amount * 100) / over)

/**
 * The definitions table's scans, and the rows inserted into the tables whose
 * foreign key references it. PostgreSQL checks such a key on every insert with
 * one index probe of the definitions table (an update that keeps the key is not
 * checked), so the scans counted here are the engine's reads plus one probe a
 * referencing insert: the two are reported apart.
 */
const DEFINITION_READS = `SELECT
  (SELECT CAST(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0) AS INTEGER) FROM pg_stat_user_tables
    WHERE schemaname = 'system' AND relname = 'automation_definitions') AS reads,
  (SELECT CAST(COALESCE(SUM(n_tup_ins), 0) AS INTEGER) FROM pg_stat_user_tables
    WHERE relid IN (SELECT conrelid FROM pg_constraint
      WHERE contype = 'f' AND confrelid = 'system.automation_definitions'::regclass)) AS probes`

/** The two counters of {@link DEFINITION_READS}, read now. */
const definitionCounters = async (
  executeQuery: ExecuteQueryFn
): Promise<{ readonly reads: number; readonly probes: number }> => {
  const row = (await executeQuery(DEFINITION_READS)).rows[0]
  return { reads: Number(row?.reads ?? 0), probes: Number(row?.probes ?? 0) }
}

if (perfMode() === 'timed') defineStartLatency(SHAPE)

for (const dialect of perfMode() === 'counts' ? perfDialects() : []) {
  test.describe(`PERF automation-fanout [${dialect}]`, () => {
    test(
      `PERF-AUTOMATION-FANOUT-${dialect.toUpperCase()}: three record automations over a batch and 100 writes`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedAdmin, executeQuery, request },
        testInfo
      ) => {
        test.setTimeout(900_000)
        const record = perfRecorder(testInfo, SHAPE, dialect)
        record('fanout', 'loadavg-start', loadAverage())
        await startServerWithSchema(automationFanoutApp, {
          databaseEngine: dialect,
          env: { ...LOAD_SERVER_ENV },
        })
        await createAuthenticatedAdmin()

        // Batch: ten orders in one request, on a fresh server.
        const batch = await request.post('/api/tables/orders/records/batch', {
          data: {
            records: Array.from({ length: BATCH }, (_, i) => ({
              fields: { reference: `B-${String(i + 1)}`, priority: 'normal', status: 'new' },
            })),
          },
          timeout: LOAD_TIMEOUT_MS,
        })
        expect(batch.status(), await batch.text()).toBe(201)
        const afterBatch = await drain(request, BATCH * AUTOMATIONS)
        const peak = sumOf(afterBatch, 'automation_runs_active_peak')
        record('batch', 'runs-active-peak', peak)
        expect(peak, 'the runs of a batch’s records overlap').toBeGreaterThanOrEqual(2)

        // Fan-out: 50 creates then 50 updates, each its own request, ten at a time.
        const before = afterBatch
        const definitionsBefore =
          dialect === 'postgres' ? await definitionCounters(executeQuery) : null
        const ids: (string | number)[] = []
        const started = performance.now()
        for (let from = 0; from < ORDERS; from += IN_FLIGHT) {
          const created = await Promise.all(
            Array.from({ length: Math.min(IN_FLIGHT, ORDERS - from) }, (_, k) =>
              request.post('/api/tables/orders/records', {
                data: {
                  fields: {
                    reference: `O-${String(from + k + 1)}`,
                    priority: isUrgent(from + k) ? 'urgent' : 'normal',
                    status: 'new',
                  },
                },
                timeout: LOAD_TIMEOUT_MS,
              })
            )
          )
          for (const response of created) {
            expect(response.status(), await response.text()).toBe(201)
            ids.push(((await response.json()) as { id: string | number }).id)
          }
        }
        for (let from = 0; from < ids.length; from += IN_FLIGHT) {
          const updated = await Promise.all(
            ids.slice(from, from + IN_FLIGHT).map((id) =>
              request.patch(`/api/tables/orders/records/${String(id)}`, {
                data: { fields: { status: 'packed' } },
                timeout: LOAD_TIMEOUT_MS,
              })
            )
          )
          for (const response of updated) expect(response.status(), await response.text()).toBe(200)
        }
        const writes = ORDERS * 2
        const runs = writes * AUTOMATIONS
        const after = await drain(request, BATCH * AUTOMATIONS + runs)
        record('fanout', 'drain-ms', Math.round(performance.now() - started), 'ms')
        record('fanout', 'loadavg-end', loadAverage())

        // States after the drain: nothing left working or waiting.
        const notZero = GAUGES_AT_REST.filter((name) => sumOf(after, name) !== 0)
        record('fanout', 'gauges-not-zero-after-drain', notZero.length)

        // Runs by status, over the fan-out.
        const delta = (name: string, ...labels: readonly string[]): number =>
          sumOf(after, name, ...labels) - sumOf(before, name, ...labels)
        const byStatus = (status: string): number =>
          delta('automation_run_count_total', `status="${status}"`)
        const statuses = new Set(
          [...after.keys()]
            .filter((key) => key.startsWith('automation_run_count_total{'))
            .map((key) => /status="([^"]*)"/.exec(key)?.[1] ?? '')
        )
        for (const status of statuses) record('fanout', `runs-${status}`, byStatus(status))
        const urgentWrites = Array.from({ length: ORDERS }, (_, i) => i).filter(isUrgent).length * 2
        const skipped = writes - urgentWrites

        // Statements, per 100 runs of a status and per 100 record events.
        for (const status of ['success', 'skipped'] as const)
          record(
            'fanout',
            `sql-statements-per-100-runs-${status}`,
            per100(
              delta('automation_runs_db_statements_total', `status="${status}"`),
              byStatus(status)
            ),
            'per-100'
          )
        record(
          'fanout',
          'sql-statements-dispatch-per-event',
          per100(
            delta('background_work_db_statements_sum', 'kind="record-event"'),
            delta('background_work_db_statements_count', 'kind="record-event"')
          ),
          'per-100'
        )
        if (definitionsBefore !== null) {
          const definitionsAfter = await definitionCounters(executeQuery)
          const probes = definitionsAfter.probes - definitionsBefore.probes
          record(
            'fanout',
            'definition-reads-engine-per-100-runs',
            per100(definitionsAfter.reads - definitionsBefore.reads - probes, runs),
            'per-100'
          )
          record('fanout', 'definition-fk-probes-per-100-runs', per100(probes, runs), 'per-100')
        }

        // Each record's writes started their automations in write order.
        const log = (
          await executeQuery(
            "SELECT reference, status FROM fanout_log WHERE reference LIKE 'O-%' ORDER BY id"
          )
        ).rows as unknown as readonly { reference: string; status: string }[]
        const firstAt = (reference: string, status: string): number =>
          log.findIndex((row) => row.reference === reference && row.status === status)
        const outOfOrder = Array.from({ length: ORDERS }, (_, i) => `O-${String(i + 1)}`).filter(
          (reference) => !(firstAt(reference, 'new') < firstAt(reference, 'packed'))
        )
        record('fanout', 'records-out-of-order', outOfOrder.length)

        expect(notZero, 'every gauge reads 0 once the automations have drained').toEqual([])
        expect(byStatus('success') + byStatus('skipped'), 'every run of the fan-out ended').toBe(
          runs
        )
        expect(byStatus('skipped'), 'four orders in five skip the screen').toBe(skipped)
        expect(log, 'one log row per write').toHaveLength(writes)
        expect(outOfOrder, 'each order’s create ran before its update').toEqual([])
      }
    )
  })
}
