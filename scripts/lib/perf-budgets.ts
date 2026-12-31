/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The count budgets of the performance check: which measured values are
 * gated, the ceiling each is held to, and the verdict of one run against
 * `scripts/baselines/perf-budgets.json`.
 *
 * Imported by `scripts/quality/check-perf-budgets.ts` (the verdict as a
 * command) and `scripts/harness/perf-check/perf-check.ts` (the verdict at the
 * end of a counts run). Run directly by neither.
 *
 * ## The model: a shrink-only ratchet, like File Size Ceilings
 *
 * The baseline holds the values the engine produced. A value over its ceiling
 * fails. `--update-baseline` LOWERS a ceiling to a better measurement, admits
 * a metric that has none yet at its measured value, and never raises one: a
 * regression cannot be written into the baseline by the command that is
 * supposed to hold it.
 *
 * ## Only costs, only counts
 *
 * A metric is budgeted only when lower is better and the value is
 * deterministic: requests, reads, document loads, data read twice, SQL
 * statements, bytes, module preloads. Whether a figure refreshed after a write
 * (1 or 0) is a fact the report prints, not a cost, so it is never ratcheted:
 * a ratchet on it would forbid the improvement it exists to record. Timings
 * are never budgeted here: across runs the machine differs.
 *
 * Bytes vary by a few between runs (an id or a token in the markup), so a byte
 * ceiling is the measured value rounded UP to the next KiB, plus one KiB.
 * Counts are held exactly.
 *
 * ## A ceiling held above its target: `mustReturn`
 *
 * The one way a ceiling goes UP is by hand, in two cases. The instrument was
 * wrong: a count that read 0 because the check never saw the cost (a grid
 * below the fold that never gets a rendered frame never mounts and never
 * reads). Or a cost is accepted until a named later change removes it
 * (DEC-1670 point 40: the inline page-connection script on every signed-in
 * page that reads a table). Such a raise carries a `mustReturn` entry naming
 * the value the ceiling must come back to, since when, why and which change
 * removes the cost. Every verdict prints the entries still open,
 * `--update-baseline` closes one once its ceiling is back at its target, and
 * `bun run perf:budgets --require-returned` fails while any is open: the check
 * to run when the cost is removed.
 *
 * A byte ceiling set tighter than `ceilingOf` (the measured value rounded up
 * to the next KiB, without the extra one) is never reached by the ratchet, so
 * its entry closes only once the ceiling is lowered by hand.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { readBaseline, writeBaseline } from './drift/baseline'
import { REPO_ROOT } from './drift/walk'

export const PERF_BUDGETS_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'perf-budgets.json')

export const PERF_BUDGETS_CHECK = 'Performance Budgets'

export const PERF_BUDGETS_UPDATE_COMMAND =
  'bun run perf:check --counts --wait && bun run perf:budgets --update-baseline'

/** The part of a measured row the verdict reads. */
export interface BudgetRow {
  readonly shape: string
  readonly scenario: string
  readonly dialect: string
  readonly mode: string
  readonly metric: string
  readonly value: number | null
  readonly unit: string
}

/** Metric names (exact, or a prefix ending in `-`) whose lower value is better and deterministic. */
const BUDGETED_METRICS: ReadonlySet<string> = new Set([
  'api-requests',
  'api-requests-after-load',
  'records-reads',
  'records-reads-after-load',
  'aggregate-reads',
  'aggregate-reads-after-load',
  'automation-calls-after-load',
  'other-api-reads-after-load',
  'document-loads',
  'planned-keys-refetched',
  // A page load's document statements, taken on its SECOND load by the same
  // process (DEC-1670 point 37: statements are gated warm). Its first load's
  // count, `sql-statements-document-cold`, is reported beside it and never
  // budgeted: it adds the one-time catalogue probes and a fresh server's
  // identity statements, which depend on what the run served before.
  'sql-statements-document-warm',
  'sql-statements-api',
  'sql-statements-api-after-load',
  'sql-statements-record-read',
  'sql-statements-list-read',
  // A bucket's files (`bucket-files`): one page of a listing, and one file served,
  // each read a second time. What they count is the deciding of who may read a
  // file: the bucket's own condition, and the feature that keeps the file.
  'sql-statements-file-listing',
  'sql-statements-file-download',
  // A list's window changed in place (DEC-1821 A2): every request the page sent for it, a
  // region partial included (`api-requests` counts `/api/` only), and the statements of
  // that region's answer.
  'requests-after-load',
  'sql-statements-region',
  'html-bytes',
  'island-props-bytes',
  'modulepreloads',
  // A return visit: the requests the reader waited for before the page showed.
  'answered-before-visible',
  // After a write: the batched re-read of the figures it concerned (`POST /api/reads`).
  'batched-rereads',
  // A page load: how many batched reads (`POST /api/reads`) its islands sent. One
  // where the page batches, 0 elsewhere: a second one is the mount batch splitting.
  'read-batches-after-load',
  // A page load: reads sent ahead of the reader (`X-Sovrium-Prefetch: 1`), a grid's
  // next page once its pager is in view. Held at what a pager in view at load
  // reads, 0 elsewhere, so a read-ahead that starts firing everywhere is caught.
  'read-ahead-reads-after-load',
  // Another user's burst reaching an open page (DEC-1675): the connections it
  // opened (none, it rides the page's one), the frames that were a `resync`
  // where each row should have been sent (none at 100 rows), and the writer's
  // own statements for the batch. The row frames themselves are reported, never
  // held: fewer is a lost change, not a saving, so a ceiling would bank the loss.
  'connections-opened',
  'resync-frames',
  'sql-statements-writer',
  // Automations outside a request (`automation-fanout`): the dispatch of each
  // record event outside its runs, per 100 events so an average is held as an
  // exact integer. The statements per run of a status are reported, not held: on
  // PostgreSQL they move between identical runs.
  'sql-statements-dispatch-per-event',
  // A run's own bookkeeping (`automation-run-bar`), per 100 runs that stop at
  // their first step: admitted at once, and queued behind runs holding the
  // automation's slots. The bar (DEC-1777 C, DEC-1780 point 8 (f)): 400 and 500,
  // 600 and 700 at `concurrency.limit: 1` on PostgreSQL. Held, unlike
  // `automation-fanout`'s per-run figures: no step here writes, and the first
  // run gave whole numbers on both engines.
  'sql-statements-per-100-runs-admitted',
  'sql-statements-per-100-runs-queued',
  // An open live connection of an app serving organisations (`organizations`,
  // PostgreSQL): the reads of the identity tables it adds to a change it carries,
  // once an identity moved (`live:judged`) and when nothing moved
  // (`live:remembered`). Held twice, under scenarios of their own: the absolute
  // figures of the app with the key and without it (`:key-off`), at what was
  // measured, and the key's own share (`:key-cost`, their difference), at the
  // 3 and 0 of ADR-185 D6.
  'identity-reads-per-connection',
])

/**
 * Scenarios measured AFTER A WRITE. What a page re-reads after a write depends
 * on when a realtime event lands inside the observation window, so the same
 * run gives 2 or 3 requests. Their reads and SQL are reported, never
 * ratcheted; only what does not race is held: their document loads, and the
 * batched re-read the write runtime sends once per answer (the page's own
 * change events are recognised by their mutation id and read nothing).
 */
const WRITE_SCENARIO = /^(?:own-write|two-contexts|row-burst|write-refresh:)/

/** The metrics held after a write: the ones no realtime event can move. */
const WRITE_HELD_METRICS: ReadonlySet<string> = new Set([
  'document-loads',
  'batched-rereads',
  'connections-opened',
  'resync-frames',
  'sql-statements-writer',
  // Automations outside a request (`automation-fanout`), per 100 so an average
  // is held as an exact integer: the statements of runs ended `success` and
  // `skipped`, and the dispatch of each record event outside its runs.
  'sql-statements-per-100-runs-success',
  'sql-statements-per-100-runs-skipped',
  'sql-statements-dispatch-per-event',
])

/**
 * The report-only shapes: the `load-*` shapes, synthetic models of large
 * business apps measured at 1k/10k/100k rows. They are run only on request
 * (`--shape load-…`, never in the default set) and their rows are never held:
 * no ceiling, no `unbudgeted`, no `unmeasured`, and `--update-baseline` never
 * writes one. Their values describe how the engine scales, which is read, not
 * ratcheted. One prefix, so a new load shape needs no edit here.
 */
export const REPORT_ONLY_SHAPE_PREFIX = 'load-'

/** Whether a shape is report-only (see `REPORT_ONLY_SHAPE_PREFIX`). */
export const isReportOnlyShape = (shape: string): boolean =>
  shape.startsWith(REPORT_ONLY_SHAPE_PREFIX)

/** Whether a scenario and metric pair is held to a ceiling. */
const isBudgetedPair = (shape: string, scenario: string, metric: string): boolean =>
  !isReportOnlyShape(shape) &&
  BUDGETED_METRICS.has(metric) &&
  (!WRITE_SCENARIO.test(scenario) || WRITE_HELD_METRICS.has(metric))

/** Whether a row is held to a ceiling. */
export const isBudgeted = (row: BudgetRow): boolean =>
  row.mode === 'counts' && isBudgetedPair(row.shape, row.scenario, row.metric)

/** Whether a baseline key still names a budgeted pair (`shape/scenario/dialect/metric`). */
const isBudgetedKey = (key: string): boolean => {
  const [shape = '', scenario = '', , metric = ''] = key.split('/')
  return isBudgetedPair(shape, scenario, metric)
}

/** `shape/scenario/dialect/metric`: one ceiling each. */
export const budgetKey = (row: BudgetRow): string =>
  `${row.shape}/${row.scenario}/${row.dialect}/${row.metric}`

const KIB = 1024

/** The ceiling a measured value is frozen at. */
export const ceilingOf = (row: BudgetRow & { readonly value: number }): number =>
  row.unit === 'bytes' ? (Math.ceil(row.value / KIB) + 1) * KIB : row.value

/** A ceiling held above the value it must return to, and why (see the module header). */
const MustReturnSchema = Schema.Struct({
  /** The ceiling once the cost is removed. */
  target: Schema.Finite,
  /** The day the ceiling was raised, `YYYY-MM-DD`. */
  since: Schema.String,
  reason: Schema.String,
  /** The change that removes the cost, by name. */
  removedBy: Schema.String,
})

const BudgetsSchema = Schema.Struct({
  note: Schema.String,
  ceilings: Schema.Record(Schema.String, Schema.Finite),
  mustReturn: Schema.optionalKey(Schema.Record(Schema.String, MustReturnSchema)),
})

export type MustReturn = Schema.Schema.Type<typeof MustReturnSchema>

export type PerfBudgets = Schema.Schema.Type<typeof BudgetsSchema>

export const BUDGETS_NOTE =
  'Shrink-only ceilings for the performance check (bun run perf:check --counts). ' +
  'Lowered and extended by `bun run perf:budgets --update-baseline`, never raised; ' +
  'a ceiling raised by hand (the instrument was wrong, or a ruling accepted a cost a later ' +
  'change removes) carries a `mustReturn` entry. ' +
  'docs/infrastructure/testing/performance-check.md'

export const readPerfBudgets = (path: string = PERF_BUDGETS_PATH): PerfBudgets =>
  readBaseline(path, BudgetsSchema, {
    check: PERF_BUDGETS_CHECK,
    updateCommand: PERF_BUDGETS_UPDATE_COMMAND,
  })

export const writePerfBudgets = (budgets: PerfBudgets, path: string = PERF_BUDGETS_PATH): void =>
  writeBaseline(path, budgets)

export interface BudgetFinding {
  readonly key: string
  readonly value: number | null
  readonly ceiling: number | undefined
}

export interface BudgetVerdict {
  /** Budgeted values over their ceiling: the regression. */
  readonly over: readonly BudgetFinding[]
  /** Budgeted values with no ceiling yet. */
  readonly unbudgeted: readonly BudgetFinding[]
  /** Budgeted metrics the run did not measure (null): a broken instrument. */
  readonly unmeasured: readonly BudgetFinding[]
  /** Values under their ceiling, which `--update-baseline` would lower to. */
  readonly lowerable: readonly BudgetFinding[]
  /** Ceilings still held above the value they must return to. */
  readonly pendingReturns: readonly (MustReturn & {
    readonly key: string
    readonly ceiling: number | undefined
  })[]
  /** How many budgeted values were held. */
  readonly held: number
  /** How many counts-mode values came from a report-only shape, and were not held. */
  readonly reportOnly: number
}

/** The `mustReturn` entries still open: their ceiling is above their target. */
export const pendingReturnsOf = (budgets: PerfBudgets): BudgetVerdict['pendingReturns'] =>
  Object.entries(budgets.mustReturn ?? {})
    .map(([key, entry]) => ({ ...entry, key, ceiling: budgets.ceilings[key] }))
    .filter((entry) => entry.ceiling !== undefined && entry.ceiling > entry.target)

export const judgeBudgets = (rows: readonly BudgetRow[], budgets: PerfBudgets): BudgetVerdict => {
  const budgeted = rows.filter(isBudgeted)
  const over: BudgetFinding[] = []
  const unbudgeted: BudgetFinding[] = []
  const unmeasured: BudgetFinding[] = []
  const lowerable: BudgetFinding[] = []
  for (const row of budgeted) {
    const key = budgetKey(row)
    const ceiling = budgets.ceilings[key]
    const finding = { key, value: row.value, ceiling }
    if (row.value === null) {
      unmeasured.push(finding)
    } else if (ceiling === undefined) {
      unbudgeted.push(finding)
    } else if (row.value > ceiling) {
      over.push(finding)
    } else if (ceilingOf({ ...row, value: row.value }) < ceiling) {
      lowerable.push(finding)
    }
  }
  return {
    over,
    unbudgeted,
    unmeasured,
    lowerable,
    pendingReturns: pendingReturnsOf(budgets),
    held: budgeted.length,
    reportOnly: rows.filter((row) => row.mode === 'counts' && isReportOnlyShape(row.shape)).length,
  }
}

/** The baseline after `--update-baseline`: lowered, extended and pruned, never raised. */
export const ratchetBudgets = (rows: readonly BudgetRow[], budgets: PerfBudgets): PerfBudgets => {
  // A ceiling on a pair that is no longer budgeted is dropped, never kept as a dead rule.
  const ceilings: Record<string, number> = Object.fromEntries(
    Object.entries(budgets.ceilings).filter(([key]) => isBudgetedKey(key))
  )
  for (const row of rows.filter(isBudgeted)) {
    if (row.value === null) continue
    const key = budgetKey(row)
    const next = ceilingOf({ ...row, value: row.value })
    const current = ceilings[key]
    if (current === undefined || next < current) ceilings[key] = next
  }
  // An entry closes once its ceiling is back at its target, or its pair is gone.
  const mustReturn = Object.fromEntries(
    pendingReturnsOf({ ...budgets, ceilings }).map((entry) => [
      entry.key,
      {
        target: entry.target,
        since: entry.since,
        reason: entry.reason,
        removedBy: entry.removedBy,
      },
    ])
  )
  return Object.keys(mustReturn).length === 0
    ? { note: BUDGETS_NOTE, ceilings }
    : { note: BUDGETS_NOTE, ceilings, mustReturn }
}

/** Whether the run passes: nothing over, nothing unbudgeted, nothing unmeasured. */
export const budgetsPass = (verdict: BudgetVerdict): boolean =>
  verdict.over.length === 0 && verdict.unbudgeted.length === 0 && verdict.unmeasured.length === 0

/** The verdict as lines, for a terminal or a job summary. */
export const describeVerdict = (verdict: BudgetVerdict): readonly string[] => {
  const lines = [
    `${verdict.held} budgeted value(s) held: ${verdict.over.length} over, ` +
      `${verdict.unbudgeted.length} unbudgeted, ${verdict.unmeasured.length} unmeasured, ` +
      `${verdict.lowerable.length} lowerable.`,
  ]
  if (verdict.reportOnly > 0) {
    lines.push(
      `  ${verdict.reportOnly} value(s) from report-only \`${REPORT_ONLY_SHAPE_PREFIX}*\` shapes: reported, never held.`
    )
  }
  for (const finding of verdict.over) {
    lines.push(`  over: ${finding.key} = ${finding.value} (ceiling ${finding.ceiling})`)
  }
  for (const finding of verdict.unbudgeted) {
    lines.push(`  unbudgeted: ${finding.key} = ${finding.value}`)
  }
  for (const finding of verdict.unmeasured) {
    lines.push(`  unmeasured: ${finding.key} (the run recorded no value)`)
  }
  if (verdict.lowerable.length > 0) {
    lines.push(
      `  ${verdict.lowerable.length} ceiling(s) can come down: \`bun run perf:budgets --update-baseline\`.`
    )
  }
  if (verdict.unbudgeted.length > 0) {
    lines.push(
      '  Admit a new metric at its measured value: `bun run perf:budgets --update-baseline`.'
    )
  }
  for (const entry of verdict.pendingReturns) {
    lines.push(
      `  must return: ${entry.key} held at ${entry.ceiling} until ${entry.removedBy} ` +
        `brings it back to ${entry.target} (since ${entry.since})`
    )
  }
  return lines
}

/** Where `bun run perf:check` writes its JSON report by default. */
export const DEFAULT_PERF_REPORT = join(REPO_ROOT, 'perf-results', 'perf-report.json')

const ReportRowsSchema = Schema.Struct({
  mode: Schema.String,
  runtime: Schema.String,
  rows: Schema.Array(
    Schema.Struct({
      shape: Schema.String,
      scenario: Schema.String,
      dialect: Schema.String,
      mode: Schema.String,
      metric: Schema.String,
      value: Schema.NullOr(Schema.Finite),
      unit: Schema.String,
    })
  ),
})

/** The rows of a `perf:check` JSON report, decoded. A missing or malformed report throws. */
export const readPerfReport = (
  path: string
): { readonly mode: string; readonly runtime: string; readonly rows: readonly BudgetRow[] } => {
  if (!existsSync(path)) {
    throw new Error(
      `${PERF_BUDGETS_CHECK}: no report at ${path}. Run \`bun run perf:check --counts --wait\` first.`
    )
  }
  return Schema.decodeUnknownSync(ReportRowsSchema)(JSON.parse(readFileSync(path, 'utf8')))
}
