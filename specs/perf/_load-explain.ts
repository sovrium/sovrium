/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The diagnosis half of the `load-*` shapes: the plan the database chose for
 * a statement shaped like the slow one, read on the shape's own test database
 * after its measured scenarios, and the time that statement takes when run
 * directly (outside the server, so no queue and no middleware).
 *
 * The statements are written by hand to the shape the engine generates
 * (`crud-read.ts`: `SELECT … FROM <view> WHERE deleted_at IS NULL … LIMIT n`,
 * and the `COUNT(*)` beside it); the server keeps no statement log, so the
 * exact text is not available to the harness. On PostgreSQL the engine's own
 * statements are also caught in flight from `pg_stat_activity` while a slow
 * API call runs (`catchActiveStatements`).
 *
 * Plans are written as text next to the run's rows
 * (`<out>/explain-<shape>-<dialect>-<size>.txt`); the numbers that matter
 * (planning and execution time, the number of materialised subqueries) are
 * rows like any other. Report-only, like every load shape.
 */

import { appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PERF_OUT_ENV, type PerfDialect, type PerfRecord } from './_perf-record'

type Query = (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>

/** One statement to explain: a name for its rows, and its text per engine. */
export interface ExplainTarget {
  readonly name: string
  readonly sql: string
  /**
   * Statements run first in the same transaction (`SET LOCAL jit = off`): the
   * fixture runs a `;`-separated text as one transaction on one connection and
   * answers the last statement. PostgreSQL only.
   */
  readonly setup?: string
  /** The engines the target applies to; every engine when absent. */
  readonly dialects?: readonly PerfDialect[]
}

/** Where a shape's plans go: beside the rows file, or nowhere when the spec runs alone. */
const planFile = (label: string): string | undefined => {
  const out = (process.env[PERF_OUT_ENV] ?? '').trim()
  return out === '' ? undefined : join(dirname(out), `explain-${label}.txt`)
}

const writePlan = (file: string | undefined, text: string): void => {
  if (file === undefined) console.log(text)
  else appendFileSync(file, `${text}\n`)
}

const time = async <T>(run: () => Promise<T>): Promise<{ result: T; ms: number }> => {
  const started = performance.now()
  const result = await run()
  return { result, ms: Math.round((performance.now() - started) * 10) / 10 }
}

/** The text of a SQLite `EXPLAIN QUERY PLAN`, indented by its tree. */
const sqlitePlanText = (rows: readonly Record<string, unknown>[]): string => {
  const depth = new Map<number, number>()
  return rows
    .map((row) => {
      const id = Number(row['id'])
      const parent = Number(row['parent'])
      const level = (depth.get(parent) ?? -1) + 1
      depth.set(id, level)
      return `${'  '.repeat(level)}${String(row['detail'])}`
    })
    .join('\n')
}

/** A millisecond figure from a PostgreSQL plan's summary line (`Planning Time: 1.2 ms`). */
const summaryMs = (text: string, label: string): number | null => {
  const match = new RegExp(`${label} Time: ([0-9.]+) ms`).exec(text)
  return match === null ? null : Number(match[1])
}

/** A metric name under a pass (`before-direct-ms`, `after-analyze-direct-ms`). */
const phaseMetric =
  (phase: string) =>
  (name: string): string =>
    `${phase}-${name}`

/**
 * Explain each target and run it directly, recording `<name>` rows under the
 * scenario `explain` (`direct-ms`, and per engine: SQLite `materialized` /
 * `co-routines` / `full-scans`; PostgreSQL `planning-ms` / `execution-ms` /
 * `shared-hit-blocks`). `phase` names a second pass (`after-analyze`).
 */
export const explainTargets = async (input: {
  readonly query: Query
  readonly dialect: PerfDialect
  readonly label: string
  readonly targets: readonly ExplainTarget[]
  readonly record: PerfRecord
  readonly phase?: string
}): Promise<void> => {
  const { query, dialect, label, targets, record, phase = 'before' } = input
  const file = planFile(label)
  for (const target of targets.filter((t) => t.dialects?.includes(dialect) ?? true)) {
    const prefix = dialect === 'postgres' && target.setup !== undefined ? `${target.setup}; ` : ''
    const scenario = `explain-${target.name}`
    const metric = phaseMetric(phase)
    try {
      if (dialect === 'sqlite') {
        const plan = await query(`EXPLAIN QUERY PLAN ${target.sql}`)
        const text = sqlitePlanText(plan.rows)
        writePlan(file, `=== ${target.name} [${phase}]\n${target.sql}\n--\n${text}\n`)
        record(scenario, metric('materialized'), (text.match(/MATERIALIZE/g) ?? []).length)
        record(scenario, metric('co-routines'), (text.match(/CO-ROUTINE/g) ?? []).length)
        record(scenario, metric('full-scans'), (text.match(/^\s*SCAN (?!.*USING)/gm) ?? []).length)
      } else {
        const plan = await query(`${prefix}EXPLAIN (ANALYZE, BUFFERS, SUMMARY) ${target.sql}`)
        const text = plan.rows.map((row) => String(Object.values(row)[0])).join('\n')
        writePlan(file, `=== ${target.name} [${phase}]\n${target.sql}\n--\n${text}\n`)
        record(scenario, metric('planning-ms'), summaryMs(text, 'Planning'), 'ms')
        record(scenario, metric('execution-ms'), summaryMs(text, 'Execution'), 'ms')
        const hits = [...text.matchAll(/shared hit=(\d+)/g)].map((m) => Number(m[1]))
        record(scenario, metric('shared-hit-blocks-top'), hits[0] ?? null)
        record(scenario, metric('subplans'), (text.match(/SubPlan \d+/g) ?? []).length)
      }
      const direct = await time(() => query(`${prefix}${target.sql}`))
      record(scenario, metric('direct-ms'), direct.ms, 'ms')
      record(scenario, metric('direct-rows'), direct.result.rows.length)
    } catch (error) {
      record(scenario, metric('error'), 1)
      writePlan(file, `=== ${target.name} [${phase}]\n${target.sql}\n-- error: ${String(error)}\n`)
    }
  }
}

/** Refresh the planner's statistics on the given tables (PostgreSQL `ANALYZE`). */
export const analyzeTables = async (
  query: Query,
  tables: readonly string[],
  record: PerfRecord
): Promise<void> => {
  const { ms } = await time(async () => {
    // A name that is a view, or no relation at all, is skipped: ANALYZE takes tables.
    for (const table of tables) await query(`ANALYZE "${table}"`).catch(() => undefined)
  })
  record('explain', 'analyze-ms', ms, 'ms')
}

/**
 * PostgreSQL only: the statements running in the test database while `inFlight`
 * runs, sampled every 100 ms from `pg_stat_activity`, written with how long
 * each had been running when last seen. What a slow API call actually sends.
 */
export const catchActiveStatements = async (
  query: Query,
  label: string,
  scenario: string,
  inFlight: Promise<unknown>
): Promise<void> => {
  const file = planFile(label)
  const seen = new Map<string, number>()
  let done = false
  void inFlight.then(
    () => {
      done = true
    },
    () => {
      done = true
    }
  )
  while (!done) {
    try {
      const active = await query(
        `SELECT query, EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000 AS ms
           FROM pg_stat_activity
          WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid()`
      )
      for (const row of active.rows) {
        const text = String(row['query'] ?? '')
        seen.set(text, Math.max(seen.get(text) ?? 0, Math.round(Number(row['ms'] ?? 0))))
      }
    } catch {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const lines = [...seen.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .map(([text, ms]) => `-- seen running ${ms} ms\n${text}`)
  writePlan(file, `=== in flight during ${scenario}\n${lines.join('\n\n') || '(none caught)'}\n`)
}
