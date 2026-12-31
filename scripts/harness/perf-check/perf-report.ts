/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows the `@perf` specs wrote, turned into the run's JSON report and its
 * markdown summary. Pure: the program in `perf-check.ts` does the I/O.
 *
 * Timings are printed beside the control shape's time to first byte measured
 * in the SAME run, never beside an earlier run: across runs the machine
 * differs (`scripts/harness/load-statistics.ts` says why a cross-run timing
 * baseline is invalid), so a timing is only read against its own control.
 */

import * as Schema from 'effect/Schema'
import type { PerfPlan } from './perf-args'

const PerfRowSchema = Schema.Struct({
  shape: Schema.String,
  scenario: Schema.String,
  dialect: Schema.Literals(['sqlite', 'postgres']),
  mode: Schema.Literals(['counts', 'timed']),
  runtime: Schema.Literals(['binary', 'source']),
  machine: Schema.Literals(['host', 'reference-2vcpu-4gb']),
  metric: Schema.String,
  value: Schema.NullOr(Schema.Finite),
  unit: Schema.Literals(['count', 'bytes', 'ms', 'per-100', 'n/a']),
})

export type PerfRow = Schema.Schema.Type<typeof PerfRowSchema>

const decodeRow = Schema.decodeUnknownSync(PerfRowSchema)

/** Parse the JSON-lines file the specs appended to. A malformed line is a broken instrument. */
export const parseRows = (jsonLines: string): readonly PerfRow[] =>
  jsonLines
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, index) => {
      try {
        return decodeRow(JSON.parse(line))
      } catch (error) {
        throw new Error(`perf row ${index + 1} is malformed: ${String(error)}\n  ${line}`, {
          cause: error,
        })
      }
    })

/** What the report records when git could not name the commit. */
export const UNKNOWN_COMMIT = 'unknown'

/**
 * The report's commit label from what `git rev-parse --short HEAD` printed:
 * the abbreviated hash, or {@link UNKNOWN_COMMIT} for no output (the call
 * failed or timed out) or anything that is not a hash (a warning git printed
 * on stdout). The label decides nothing: a report with `unknown` is as good a
 * measurement as any other, and is not one to cite by commit.
 */
export const commitLabelOf = (stdout: string | undefined): string => {
  const label = (stdout ?? '').trim()
  return /^[0-9a-f]{7,40}$/.test(label) ? label : UNKNOWN_COMMIT
}

export interface PerfReport {
  readonly version: 1
  readonly generatedAt: string
  readonly commit: string
  readonly mode: PerfPlan['mode']
  readonly runtime: 'binary' | 'source'
  /** `host`, or `reference-2vcpu-4gb`: the servers and PostgreSQL ran confined (`--reference-machine`). */
  readonly machine: PerfRow['machine']
  readonly shapes: readonly string[]
  readonly dialects: readonly string[]
  /** What the run was told it is (`SOVRIUM_PERF_RUN`, e.g. `run1`): two runs of one shape are read side by side. */
  readonly runLabel?: string | undefined
  /** The commit the compiled binary was built from (its build stamp), when the run used it. */
  readonly binaryCommit?: string | undefined
  /** The machine's one-minute load average when the run started and ended. */
  readonly loadAverage?: { readonly start: number; readonly end: number } | undefined
  /** The load gate the load shapes' windows started under (`--load-max`), on a load-only run. */
  readonly loadGate?: number | undefined
  readonly rows: readonly PerfRow[]
}

/** The machine a plan measures on, as its rows must name it. */
export const planMachine = (plan: Pick<PerfPlan, 'referenceMachine'>): PerfRow['machine'] =>
  plan.referenceMachine ? 'reference-2vcpu-4gb' : 'host'

/** What went wrong with a run's rows, as sentences; empty when the run measured what it promised. */
export const rowProblems = (plan: PerfPlan, rows: readonly PerfRow[]): readonly string[] => {
  const problems: string[] = []
  for (const shape of plan.shapes) {
    for (const dialect of plan.dialects) {
      if (!rows.some((row) => row.shape === shape && row.dialect === dialect)) {
        problems.push(`no row for shape ${shape} on ${dialect}: the spec did not measure it`)
      }
    }
  }
  const wrongMode = rows.filter((row) => row.mode !== plan.mode)
  if (wrongMode.length > 0) problems.push(`${wrongMode.length} row(s) carry another mode`)
  const runtimes = new Set(rows.map((row) => row.runtime))
  if (runtimes.size > 1) problems.push('rows mix the binary and source runtimes')
  const machine = planMachine(plan)
  const elsewhere = rows.filter((row) => row.machine !== machine)
  if (elsewhere.length > 0) {
    problems.push(`${elsewhere.length} row(s) were not measured on the ${machine} machine`)
  }
  return problems
}

/** Whether a row records the harness failing (`boot-error`, `seed-error`, `body-error`, a plan's `error`). */
const isHarnessError = (row: PerfRow): boolean =>
  (row.metric === 'error' || row.metric.endsWith('-error')) && row.value !== null && row.value > 0

/**
 * The harness errors of a run, one sentence each: a boot the server refused,
 * a seed or a body that threw. The load rig records them as rows and its test
 * passes so the next size still runs; read beside an empty table, a refused
 * boot looks like a scenario with nothing to say. Printed loudly by
 * `perf-check.ts` and at the head of the summary. They change no exit code:
 * whether one should is the maintainer's call.
 */
export const harnessErrors = (rows: readonly PerfRow[]): readonly string[] =>
  rows.filter(isHarnessError).map((row) => {
    const measured = rows.some(
      (other) =>
        other.shape === row.shape &&
        other.dialect === row.dialect &&
        !isHarnessError(other) &&
        other.scenario.split('@')[1] === row.scenario.split('@')[1] &&
        !/^(boot|shape)(@|$)/.test(other.scenario)
    )
    return `${row.shape} on ${row.dialect}: ${row.metric} at ${row.scenario}${
      measured ? '' : ' (nothing measured at that size)'
    }`
  })

export const buildReport = (input: {
  readonly plan: PerfPlan
  readonly rows: readonly PerfRow[]
  readonly commit: string
  readonly now: Date
  readonly runLabel?: string | undefined
  readonly binaryCommit?: string | undefined
  readonly loadAverage?: { readonly start: number; readonly end: number } | undefined
  readonly loadGate?: number | undefined
}): PerfReport => ({
  version: 1,
  generatedAt: input.now.toISOString(),
  commit: input.commit,
  mode: input.plan.mode,
  runtime: input.rows.some((row) => row.runtime === 'source') ? 'source' : 'binary',
  machine: planMachine(input.plan),
  shapes: input.plan.shapes,
  dialects: input.plan.dialects,
  ...(input.runLabel === undefined ? {} : { runLabel: input.runLabel }),
  ...(input.binaryCommit === undefined ? {} : { binaryCommit: input.binaryCommit }),
  ...(input.loadAverage === undefined ? {} : { loadAverage: input.loadAverage }),
  ...(input.loadGate === undefined ? {} : { loadGate: input.loadGate }),
  rows: input.rows,
})

/**
 * The windows the load gate refused, one sentence each (`load-gate-refused`):
 * the machine stayed above `--load-max`, so nothing was measured there.
 */
export const loadGateRefusals = (rows: readonly PerfRow[]): readonly string[] =>
  rows
    .filter(
      (row) => row.metric.endsWith('load-gate-refused') && row.value !== null && row.value > 0
    )
    .map((row) => `${row.shape} on ${row.dialect}: ${row.scenario} (${row.metric})`)

const formatValue = (row: PerfRow | undefined): string => {
  if (row === undefined) return '—'
  // Unknown: the server under test writes no such series. Never shown as 0.
  if (row.unit === 'n/a') return 'n/a'
  if (row.value === null) return 'not reached'
  if (row.unit === 'bytes') return `${(row.value / 1024).toFixed(1)} KiB`
  if (row.unit === 'ms') return `${row.value} ms`
  // A per-100 figure is a total over 100 (runs, events, reads), never a per-one value.
  if (row.unit === 'per-100') return `${row.value} per 100`
  return String(row.value)
}

/** The control's p50 time to first byte on a dialect, in this run. */
const controlTtfb = (rows: readonly PerfRow[], dialect: string): number | undefined => {
  const row = rows.find(
    (candidate) =>
      candidate.shape === 'control' &&
      candidate.dialect === dialect &&
      candidate.metric === 'ttfb-p50'
  )
  return row?.value ?? undefined
}

/** A timing beside the control's, as "× control", when both exist. */
const versusControl = (row: PerfRow | undefined, rows: readonly PerfRow[]): string => {
  if (row === undefined || row.value === null || row.unit !== 'ms') return ''
  if (!row.metric.startsWith('ttfb')) return ''
  const control = controlTtfb(rows, row.dialect)
  if (control === undefined || control <= 0) return ''
  return ` (${(row.value / control).toFixed(1)}× control)`
}

/** The markdown summary: one table per shape, a row per scenario and metric, a column per dialect. */
export const renderSummary = (report: PerfReport): string => {
  const lines: string[] = [
    `# Performance check: ${report.mode}`,
    '',
    `- Commit: \`${report.commit}\``,
    `- Generated: ${report.generatedAt}`,
    `- Runtime: **${report.runtime}**${
      report.runtime === 'source'
        ? ' (servers ran from source: iterating only, not a reported number)'
        : ' (compiled binary)'
    }`,
    `- Machine: **${report.machine}**${
      report.machine === 'host'
        ? ' (no confinement: a timing here is not the reference figure)'
        : ' (server and PostgreSQL confined together to 2 CPUs / 4 GiB)'
    }`,
    `- Engines: ${report.dialects.join(', ')}`,
    ...(report.runLabel === undefined ? [] : [`- Run: ${report.runLabel}`]),
    ...(report.binaryCommit === undefined
      ? []
      : [`- Binary built from: \`${report.binaryCommit}\``]),
    ...(report.loadAverage === undefined
      ? []
      : [`- Load average: ${report.loadAverage.start} at start, ${report.loadAverage.end} at end`]),
    ...(report.loadGate === undefined
      ? []
      : [
          `- Load gate: a measured window starts only at a one-minute load at or under ${report.loadGate} (\`--load-max\`); a single run above it is not a result`,
        ]),
  ]
  const refused = loadGateRefusals(report.rows)
  if (refused.length > 0) {
    lines.push(
      '',
      `## REFUSED BY THE LOAD GATE (${refused.length})`,
      '',
      'The machine stayed above the gate: nothing after these windows was measured.',
      '',
      ...refused.map((line) => `- **${line}**`)
    )
  }
  const errors = harnessErrors(report.rows)
  if (errors.length > 0) {
    lines.push(
      '',
      `## HARNESS ERRORS (${errors.length})`,
      '',
      'The rig failed here, so a missing value below is not a measurement. The test still passed (report-only).',
      '',
      ...errors.map((error) => `- **${error}**`)
    )
  }
  if (report.mode === 'timed') {
    lines.push(
      '- Timings are read against the `control` shape measured in this same run. Never compare them with another run.'
    )
  }
  for (const shape of report.shapes) {
    const shapeRows = report.rows.filter((row) => row.shape === shape)
    lines.push('', `## ${shape}`, '')
    if (shapeRows.length === 0) {
      lines.push('No row: the shape was not measured.')
      continue
    }
    lines.push(
      `| Scenario | Metric | ${report.dialects.join(' | ')} |`,
      `|---|---|${report.dialects.map(() => '---').join('|')}|`
    )
    const keys = [...new Set(shapeRows.map((row) => `${row.scenario}\u0000${row.metric}`))]
    for (const key of keys) {
      const [scenario = '', metric = ''] = key.split('\u0000')
      const cells = report.dialects.map((dialect) => {
        const row = shapeRows.find(
          (candidate) =>
            candidate.scenario === scenario &&
            candidate.metric === metric &&
            candidate.dialect === dialect
        )
        return `${formatValue(row)}${versusControl(row, report.rows)}`
      })
      lines.push(`| ${scenario} | ${metric} | ${cells.join(' | ')} |`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

/** One request of a scenario's list, as the specs wrote it (`specs/perf/_perf-record.ts`). */
interface ListedRequest {
  readonly seq?: number
  readonly startMs?: number
  readonly endMs?: number
  readonly method?: string
  readonly url?: string
  readonly kind?: string
  readonly prefetch?: boolean
  readonly status?: number
  readonly sql?: number
}

interface RequestListLine {
  readonly shape?: string
  readonly scenario?: string
  readonly dialect?: string
  readonly notes?: Readonly<{ [name: string]: string | null }>
  readonly requests?: readonly ListedRequest[]
  readonly sockets?: readonly {
    readonly seq?: number
    readonly atMs?: number
    readonly url?: string
  }[]
}

const parseListLine = (line: string): RequestListLine | undefined => {
  try {
    return JSON.parse(line) as RequestListLine
  } catch {
    // A line cut short by a killed run names nothing; the verdict never reads these.
    return undefined
  }
}

/**
 * The request lists behind the values that came out over their ceiling: for
 * each `shape/scenario/dialect` among `overKeys` (budget keys,
 * `shape/scenario/dialect/metric`), every request the scenario's counts
 * counted and every connection the page opened meanwhile, in the browser's
 * order. A count that moved is named request by request in the run that moved
 * it, which an intermittent one never gets from a re-run. Decides nothing.
 */
export const describeOverRequests = (
  overKeys: readonly string[],
  requestLines: string
): readonly string[] => {
  const wanted = [...new Set(overKeys.map((key) => key.split('/').slice(0, 3).join('/')))]
  if (wanted.length === 0) return []
  const lists = requestLines
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map(parseListLine)
    .filter((list): list is RequestListLine => list !== undefined)
  return wanted.flatMap((key) => {
    const list = lists.findLast(
      (candidate) => `${candidate.shape}/${candidate.scenario}/${candidate.dialect}` === key
    )
    if (list === undefined)
      return [`  requests of ${key}: none recorded (the scenario keeps no list)`]
    const events = [
      ...(list.requests ?? []).map((request) => ({
        seq: request.seq ?? 0,
        text:
          `+${request.startMs ?? '?'}ms..${request.endMs ?? 'unanswered'} ${request.method} ${request.url} ` +
          `[${request.kind}${request.prefetch === true ? ', read ahead' : ''}] ` +
          `${request.status ?? 'no status'}, sql ${request.sql ?? 'n/a'}`,
      })),
      ...(list.sockets ?? []).map((socket) => ({
        seq: socket.seq ?? 0,
        text: `+${socket.atMs ?? '?'}ms connection opened ${socket.url}`,
      })),
    ].toSorted((a, b) => a.seq - b.seq)
    const notes = Object.entries(list.notes ?? {}).map(([name, value]) => `${name}: ${value}`)
    return [
      `  requests of ${key} (${list.requests?.length ?? 0}, static files left out${
        notes.length === 0 ? '' : `; ${notes.join(', ')}`
      }):`,
      ...events.map((event) => `    ${event.text}`),
    ]
  })
}
