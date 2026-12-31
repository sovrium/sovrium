/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The soak's report, in Markdown: the gates first, then every clock the house
 * rule says to report and never to gate. Pure, so its arithmetic is tested.
 */

import {
  cpuShares,
  heapLows,
  heapTrend,
  median,
  mib,
  quantile,
  type GateOutcome,
  type Reading,
  type SoakEvidence,
} from './soak-metrics'

/** What one driver saw: answers by status, and how long they took. */
export interface DriverTally {
  readonly name: string
  readonly byStatus: Readonly<Record<string, number>>
  readonly latenciesMs: readonly number[]
  readonly peakInFlight: number
}

/** What the injected stall showed. */
export interface StallObservation {
  readonly atMs: number
  readonly heldMs: number
  /** The longest event-loop delay read after the stall, in seconds. */
  readonly maxDelayAfter: number | undefined
  /** Milliseconds from the stall until the longest delay read under `recoveredBelow` again. */
  readonly recoveredAfterMs: number | undefined
  readonly recoveredBelow: number
  /** The probe webhook after the stall: its status and how long it took. */
  readonly probeStatus: number | undefined
  readonly probeMs: number | undefined
}

/** Everything the report prints beyond the gates' evidence. */
export interface SoakRun {
  readonly label: string
  readonly minutes: number
  readonly compression: number
  readonly cronCount: number
  readonly everySeconds: number
  readonly otlpEveryMs: number
  readonly drivers: readonly DriverTally[]
  readonly runsByStatus: Readonly<Record<string, Readonly<Record<string, number>>>>
  readonly stall: StallObservation | undefined
  readonly unfinishedAtEnd: Readonly<Record<string, number>>
}

const ms = (value: number): string => `${(value * 1000).toFixed(1)} ms`
const pct = (share: number): string => `${(share * 100).toFixed(1)} %`

/** The readings split in three equal spans of time after the warm-up. */
const thirds = (readings: readonly Reading[], fromMs: number): readonly (readonly Reading[])[] => {
  const after = readings.filter((r) => r.atMs >= fromMs)
  const last = after.at(-1)?.atMs ?? fromMs
  const span = (last - fromMs) / 3
  return [0, 1, 2].map((i) =>
    after.filter(
      (r) => r.atMs >= fromMs + i * span && (i === 2 ? true : r.atMs < fromMs + (i + 1) * span)
    )
  )
}

/** One row of the per-third table: delay, CPU and memory over that span. */
const thirdRow = (label: string, readings: readonly Reading[]): string => {
  if (readings.length === 0) return `| ${label} | - | - | - | - | - | - |`
  const shares = cpuShares(readings).map((s) => s.share)
  const gcShares = cpuShares(readings, (r) => r.gcCpuSeconds).map((s) => s.share)
  return [
    label,
    ms(median(readings.map((r) => r.delay.p50))),
    ms(median(readings.map((r) => r.delay.p99))),
    ms(Math.max(...readings.map((r) => r.delay.max))),
    shares.length === 0 ? '-' : pct(shares.reduce((a, b) => a + b, 0) / shares.length),
    gcShares.length === 0 ? 'n/a' : pct(gcShares.reduce((a, b) => a + b, 0) / gcShares.length),
    mib(median(readings.map((r) => r.rssBytes))),
  ]
    .join(' | ')
    .replace(/^/, '| ')
    .replace(/$/, ' |')
}

const gateLine = (gate: GateOutcome): string =>
  `| ${gate.passed ? 'pass' : 'FAIL'} | ${gate.name} | ${gate.detail} |`

const driverLine = (driver: DriverTally): string => {
  const statuses = Object.entries(driver.byStatus)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => `${status}: ${String(count)}`)
    .join(', ')
  return `| ${driver.name} | ${statuses} | ${driver.latenciesMs.length === 0 ? '-' : `${quantile(driver.latenciesMs, 0.5).toFixed(0)} / ${quantile(driver.latenciesMs, 0.99).toFixed(0)} ms`} | ${String(driver.peakInFlight)} |`
}

/** The whole report. */
export const renderReport = (
  run: SoakRun,
  evidence: SoakEvidence,
  gates: readonly GateOutcome[]
): string => {
  const inStall = (atMs: number): boolean =>
    evidence.stall !== undefined && atMs >= evidence.stall.fromMs && atMs < evidence.stall.toMs
  const lows = heapLows(evidence.readings, evidence.windowMs, evidence.warmupMs, inStall)
  const trend = heapTrend(lows)
  const steady = evidence.readings.filter((r) => !inStall(r.atMs))
  const [first = [], middle = [], last = []] = thirds(steady, evidence.warmupMs)
  const productionHours = (run.minutes * run.compression) / 60
  const perProductionDay =
    trend === undefined ? undefined : (trend.slopeBytesPerHour / run.compression) * 24
  return [
    `# Soak check: ${run.label}`,
    '',
    `${String(run.minutes)} min at x${String(run.compression)} (about ${productionHours.toFixed(1)} h of production load): ` +
      `${String(run.cronCount)} crons every ${String(run.everySeconds)} s, two webhooks every ${String(run.everySeconds)} s, ` +
      `one OTLP batch every ${String(run.otlpEveryMs)} ms. Warm-up ${String(evidence.warmupMs / 60_000)} min, ` +
      `heap low points over ${String(evidence.windowMs / 1000)} s windows.`,
    '',
    '## Gates (counts and bytes)',
    '',
    '| | Gate | Reading |',
    '| --- | --- | --- |',
    ...gates.map(gateLine),
    '',
    '## Heap low points',
    '',
    trend === undefined
      ? 'Too few windows for a trend.'
      : `Fitted slope ${mib(trend.slopeBytesPerHour)} per soak hour, about ${mib(perProductionDay ?? 0)} per production day at this compression.`,
    '',
    '| Window from | Low point |',
    '| --- | --- |',
    ...lows.map((low) => `| ${(low.startMs / 60_000).toFixed(1)} min | ${mib(low.lowBytes)} |`),
    '',
    '## Clocks, reported not gated',
    '',
    '| Third | delay p50 (median) | delay p99 (median) | delay max | CPU (one core = 100 %) | GC CPU | RSS (median) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    thirdRow('first', first),
    thirdRow('middle', middle),
    thirdRow('last', last),
    '',
    '## Drivers',
    '',
    '| Driver | Answers by status | Latency p50 / p99 | Peak in flight |',
    '| --- | --- | --- | --- |',
    ...run.drivers.map(driverLine),
    '',
    '## Runs by automation',
    '',
    '| Automation | Runs by status | Unfinished at the end |',
    '| --- | --- | --- |',
    ...Object.entries(run.runsByStatus)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([name, statuses]) =>
          `| ${name} | ${Object.entries(statuses)
            .map(([status, count]) => `${status}: ${String(count)}`)
            .join(', ')} | ${String(run.unfinishedAtEnd[name] ?? 0)} |`
      ),
    '',
    '## Injected stall',
    '',
    run.stall === undefined
      ? 'No stall was injected.'
      : [
          `Main thread held ${String(run.stall.heldMs)} ms at ${(run.stall.atMs / 60_000).toFixed(1)} min.`,
          `Longest delay read after it: ${run.stall.maxDelayAfter === undefined ? 'none' : ms(run.stall.maxDelayAfter)}.`,
          `Longest delay back under ${ms(run.stall.recoveredBelow)} after: ${run.stall.recoveredAfterMs === undefined ? 'never within the run' : `${(run.stall.recoveredAfterMs / 1000).toFixed(0)} s`} (the figure is the worst of the last minute, so about 60 s is the floor).`,
          `Probe webhook after the stall: ${run.stall.probeStatus === undefined ? 'no answer' : `${String(run.stall.probeStatus)} in ${String(run.stall.probeMs ?? 0)} ms`}.`,
        ].join('\n'),
    '',
  ].join('\n')
}
