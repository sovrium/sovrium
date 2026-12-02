/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs that are counted rather than kept in the run history.
 *
 * A page that reads its data through a webhook automation would otherwise
 * store a run, with its steps, on every view. So a webhook run that only READ
 * is not kept once it succeeds, when its trigger declares no `history`: it is
 * counted, per automation and per hour, instead. Read-only is judged from
 * what the run actually did, at its end: record reads, conditions, the
 * webhook answer, and code whose own calls were only those. A run that wrote,
 * sent, called a connection or another automation, asked an AI, paused, or
 * ran anything else is kept as before.
 *
 * A run of a webhook trigger that declares `revealWriteOnly` is always kept
 * when the trigger declares no `history`: each run is the trace of one
 * disclosure of a stored secret, which a tally cannot answer for.
 *
 * A run answering 5xx, failing, timing out, running out of retries or being
 * cancelled is always kept. An explicit `history` wins: `full` keeps every
 * run, and a `none` run that succeeds, which keeps no row already, is counted
 * the same way so it does not vanish without a trace.
 */

import type { TriggerHistory } from './trigger/trigger-history'

/** The record reads: a read-only run made at least one of them. */
const RECORD_READS: ReadonlySet<string> = new Set([
  'record/read',
  'record/list',
  'record/aggregate',
])

/** The action kinds (`type/operator`) a read-only run may run. */
const READ_ONLY_KINDS: ReadonlySet<string> = new Set([
  ...RECORD_READS,
  'filter/continue',
  'webhook/response',
])

/** A code step: read-only when every call it made was. */
const CODE_KIND = 'code/runTypescript'

/** The kind an action is dispatched under: `type/operator`, or the bare type. */
export const actionKindOf = (type: string, operator: string | undefined): string =>
  operator === undefined || operator === '' ? type : `${type}/${operator}`

/** One step a run executed, as the read-only judgement reads it. */
export interface RanStep {
  readonly type: string
  readonly operator?: string
  readonly status: string
}

/** Whether a kind is one a read-only run may run, a code step included. */
const mayRun = (kind: string): boolean => READ_ONLY_KINDS.has(kind) || kind === CODE_KIND

/**
 * Whether a run only read: it read records, and every step it ran and every
 * action its code steps called (`calls`, as `type/operator`) is a record read,
 * a condition, the webhook answer, or code whose calls were themselves only
 * those. A step that never ran (`skipped`) did nothing. A run that read no
 * record (code that only computed, say) is not a read model, and is kept.
 */
export const ranOnlyReads = (steps: readonly RanStep[], calls: readonly string[]): boolean => {
  const kinds = [
    ...steps
      .filter((step) => step.status !== 'skipped')
      .map((step) => actionKindOf(step.type, step.operator)),
    ...calls,
  ]
  return kinds.some((kind) => RECORD_READS.has(kind)) && kinds.every(mayRun)
}

/** What a run's end tells the judgement. */
export interface RunEnd {
  /** The `history` its trigger declares, if any. */
  readonly history: TriggerHistory | undefined
  /** A top-level webhook run whose answer went back to the caller who sent it. */
  readonly answeredWebhook: boolean
  /** Its engine status (`success`, `failure`, `timed-out`, ...). */
  readonly status: string
  /** The status its webhook answer carried, when a step chose one. */
  readonly answerStatus: number | undefined
  /** Whether it only read ({@link ranOnlyReads}). */
  readonly readOnly: boolean
  /** Whether its trigger is a webhook declaring `revealWriteOnly`. */
  readonly reveals: boolean
}

/** How a counted run is counted: whether its answer was a 4xx. */
export interface UnkeptRunCount {
  readonly clientError: boolean
}

/** The engine statuses of a run that succeeded. */
const SUCCEEDED: ReadonlySet<string> = new Set(['success', 'completed', 'completed-with-errors'])

const isClientError = (status: number | undefined): boolean =>
  status !== undefined && status >= 400 && status < 500

/**
 * How the run is counted when it is counted rather than kept, or `undefined`
 * when it is kept. A `none` run that succeeded is counted, as it already
 * keeps no row; a run of a trigger declaring no `history` is counted when it
 * is a webhook run that succeeded, only read, and chose an answer below 500,
 * unless its trigger reveals write-only fields, whose every run is kept.
 */
export const unkeptRunCount = (end: RunEnd): UnkeptRunCount | undefined => {
  if (end.history === 'none') {
    return SUCCEEDED.has(end.status) ? { clientError: isClientError(end.answerStatus) } : undefined
  }
  if (end.history !== undefined || end.reveals || !end.answeredWebhook || !end.readOnly) {
    return undefined
  }
  if (end.status !== 'success' || end.answerStatus === undefined || end.answerStatus >= 500) {
    return undefined
  }
  return { clientError: isClientError(end.answerStatus) }
}

/**
 * The hour a counted run is counted in: its end instant truncated to the UTC
 * hour, `YYYY-MM-DDTHH`. Text, so no driver shifts it by a time zone, and its
 * order is the order of time.
 */
export const unkeptRunHour = (at: Readonly<Date>): string => at.toISOString().slice(0, 13)

/**
 * A counted run's duration in whole milliseconds, rounded up: a run that ended
 * within the millisecond it started in still took time.
 */
export const unkeptRunDurationMs = (startedAt: Readonly<Date>, endedAt: Readonly<Date>): number =>
  Math.max(1, endedAt.getTime() - startedAt.getTime())

/** One automation's counted runs in one hour. */
export interface UnkeptRunHourTally {
  readonly automationName: string
  readonly hour: string
  readonly runs: number
  readonly clientErrors: number
  readonly totalMs: number
  readonly slowestMs: number
}

/** One automation's counted runs over a window, as the admin catalog reports them. */
export interface UnkeptRunsSummary {
  readonly count: number
  readonly clientErrors: number
  readonly averageMs: number
  readonly slowestMs: number
}

interface Sum {
  readonly runs: number
  readonly clientErrors: number
  readonly totalMs: number
  readonly slowestMs: number
}

const EMPTY_SUM: Sum = { runs: 0, clientErrors: 0, totalMs: 0, slowestMs: 0 }

const addHour = (sum: Sum, hour: UnkeptRunHourTally): Sum => ({
  runs: sum.runs + hour.runs,
  clientErrors: sum.clientErrors + hour.clientErrors,
  totalMs: sum.totalMs + hour.totalMs,
  slowestMs: Math.max(sum.slowestMs, hour.slowestMs),
})

/**
 * The hourly tallies summed per automation: how many runs, how many answered
 * 4xx, their average (total over count) and their slowest duration. An
 * automation with no counted run has no entry.
 */
export const summariseUnkeptRuns = (
  hours: readonly UnkeptRunHourTally[]
): ReadonlyMap<string, UnkeptRunsSummary> => {
  const sums = hours.reduce<ReadonlyMap<string, Sum>>(
    (acc, hour) =>
      new Map([
        ...acc,
        [hour.automationName, addHour(acc.get(hour.automationName) ?? EMPTY_SUM, hour)],
      ]),
    new Map()
  )
  return new Map(
    [...sums]
      .filter(([, sum]) => sum.runs > 0)
      .map(([name, sum]) => [
        name,
        {
          count: sum.runs,
          clientErrors: Math.min(sum.clientErrors, sum.runs),
          averageMs: Math.min(sum.totalMs / sum.runs, sum.slowestMs),
          slowestMs: sum.slowestMs,
        },
      ])
  )
}
