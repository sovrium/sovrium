/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The soak's arithmetic, kept pure so it is unit-tested: reading a scrape of
 * `/api/metrics`, the heap's low points, the delay and CPU summaries, and the
 * verdict.
 *
 * WHAT IS A GATE AND WHAT IS A REPORT (`.claude/rules/data-loading.md`, L5:
 * gate counts and bytes, report clocks):
 *
 * | Figure | Kind | Why |
 * | --- | --- | --- |
 * | heap low points, last third against first third | GATE (bytes) | the heap must not grow under a steady load |
 * | runs unfinished per automation, at most the waiting cap plus the running slots | GATE (count) | the `/v1/logs` cap must hold |
 * | refused writes, failed runs, `5xx` other than `503` | GATE (count) | none is expected at this load |
 * | the load happened: runs completed per cron, answers per driver | GATE (count, a floor) | a soak that ran nothing proves nothing |
 * | a write admitted after the injected stall | GATE (count) | the server must recover from a stall |
 * | event-loop delay p50/p99/max, CPU share, GC CPU, time to recover | REPORT (clocks) | they move with the machine |
 *
 * A heap figure is `runtime_heap_size`, the bytes in use at the scrape,
 * garbage included: a single reading says little, the LOWEST reading of a
 * window is what survived the collections in it, so the gate compares those.
 */

/** One sample line of a text exposition. */
export interface Sample {
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
  readonly value: number
}

const SAMPLE_LINE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)(?:\s+\d+)?$/
const LABEL_PAIR = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g

/** The sample lines of a Prometheus text exposition; a line that is not one is skipped. */
export const parseExposition = (text: string): readonly Sample[] =>
  text
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .flatMap((line) => {
      const match = SAMPLE_LINE.exec(line)
      if (match === null) return []
      const labels = Object.fromEntries(
        [...(match[2] ?? '').matchAll(LABEL_PAIR)].map((pair) => [pair[1] ?? '', pair[2] ?? ''])
      )
      const raw = match[3] ?? ''
      const value = raw === '+Inf' ? Infinity : raw === '-Inf' ? -Infinity : Number(raw)
      return [{ name: match[1] ?? '', labels, value }]
    })

/** The value of the sample with this name and these labels, `undefined` when absent. */
export const valueOf = (
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>> = {}
): number | undefined =>
  samples.find(
    (s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v)
  )?.value

/** The event-loop delay of the last minute, in seconds. */
export interface Delay {
  readonly p50: number
  readonly p90: number
  readonly p99: number
  readonly max: number
}

/** One scrape of the running server, with the database's count of unfinished runs. */
export interface Reading {
  /** Milliseconds since the load started. */
  readonly atMs: number
  readonly heapBytes: number
  readonly heapCapacityBytes: number
  readonly rssBytes: number
  /** Cumulative CPU seconds, user plus system. */
  readonly cpuSeconds: number
  /** Cumulative CPU seconds of the collector threads; `undefined` off Linux. */
  readonly gcCpuSeconds: number | undefined
  readonly delay: Delay
  /** Runs not yet ended, by automation name. */
  readonly unfinished: Readonly<Record<string, number>>
}

/** The metric families a reading needs; a scrape missing one is a broken instrument. */
export const REQUIRED_FAMILIES = [
  'runtime_heap_size',
  'runtime_heap_capacity',
  'process_memory_rss',
  'process_cpu_time_total',
  'runtime_eventloop_delay',
] as const

/**
 * A reading out of one scrape, or the names of the families it lacks: the
 * runtime figures appear only with `SOVRIUM_METRICS_TOKEN` set, and a server
 * older than them has none, which the soak reports rather than reads as zero.
 */
export const readingOf = (
  samples: readonly Sample[],
  atMs: number,
  unfinished: Readonly<Record<string, number>>
): Reading | { readonly missing: readonly string[] } => {
  const missing = REQUIRED_FAMILIES.filter((name) => valueOf(samples, name) === undefined)
  if (missing.length > 0) return { missing }
  const delay = (quantile: string): number =>
    valueOf(samples, 'runtime_eventloop_delay', { quantile }) ?? Number.NaN
  return {
    atMs,
    heapBytes: valueOf(samples, 'runtime_heap_size') ?? 0,
    heapCapacityBytes: valueOf(samples, 'runtime_heap_capacity') ?? 0,
    rssBytes: valueOf(samples, 'process_memory_rss') ?? 0,
    cpuSeconds:
      (valueOf(samples, 'process_cpu_time_total', { state: 'user' }) ?? 0) +
      (valueOf(samples, 'process_cpu_time_total', { state: 'system' }) ?? 0),
    gcCpuSeconds: valueOf(samples, 'runtime_gc_cpu_time_total'),
    delay: { p50: delay('0.5'), p90: delay('0.9'), p99: delay('0.99'), max: delay('1') },
    unfinished,
  }
}

/** The `q` quantile (0..1) of `values`, nearest rank; `NaN` for none. */
export const quantile = (values: readonly number[], q: number): number => {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))
  return sorted[rank] ?? Number.NaN
}

/** The median of `values`. */
export const median = (values: readonly number[]): number => quantile(values, 0.5)

/** The lowest heap reading of one window. */
export interface HeapLow {
  readonly startMs: number
  readonly lowBytes: number
}

/**
 * The lowest `heapBytes` of each `windowMs` window from `fromMs` on, skipping
 * the readings in `excluded` (the stall and its aftermath). A window with no
 * reading has no low point.
 */
export const heapLows = (
  readings: readonly Reading[],
  windowMs: number,
  fromMs: number,
  excluded: (atMs: number) => boolean = () => false
): readonly HeapLow[] => {
  const byWindow = new Map<number, number>()
  for (const reading of readings) {
    if (reading.atMs < fromMs || excluded(reading.atMs)) continue
    const start = fromMs + Math.floor((reading.atMs - fromMs) / windowMs) * windowMs
    const low = byWindow.get(start)
    byWindow.set(start, low === undefined ? reading.heapBytes : Math.min(low, reading.heapBytes))
  }
  return [...byWindow.entries()]
    .sort(([a], [b]) => a - b)
    .map(([startMs, lowBytes]) => ({ startMs, lowBytes }))
}

/** The least-squares slope of `y` over `x`; 0 under two points. */
export const slope = (points: readonly { readonly x: number; readonly y: number }[]): number => {
  if (points.length < 2) return 0
  const n = points.length
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n
  const num = points.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0)
  const den = points.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0)
  return den === 0 ? 0 : num / den
}

/** The share of one core the process used between consecutive readings, from 0 (1 is a full core). */
export const cpuShares = (
  readings: readonly Reading[],
  pick: (reading: Reading) => number | undefined = (reading) => reading.cpuSeconds
): readonly { readonly atMs: number; readonly share: number }[] =>
  readings.slice(1).flatMap((reading, i) => {
    const previous = readings[i]
    const now = pick(reading)
    const before = previous === undefined ? undefined : pick(previous)
    if (previous === undefined || now === undefined || before === undefined) return []
    const wallSeconds = (reading.atMs - previous.atMs) / 1000
    return wallSeconds <= 0 ? [] : [{ atMs: reading.atMs, share: (now - before) / wallSeconds }]
  })

/** How the heap's low points moved: the first third against the last third of the windows. */
export interface HeapTrend {
  readonly windows: number
  readonly firstBytes: number
  readonly lastBytes: number
  readonly growthBytes: number
  /** Bytes per hour of soak, fitted over every window's low point. */
  readonly slopeBytesPerHour: number
}

/** The trend of {@link heapLows}; `undefined` under {@link MIN_HEAP_WINDOWS} windows. */
export const heapTrend = (lows: readonly HeapLow[]): HeapTrend | undefined => {
  if (lows.length < MIN_HEAP_WINDOWS) return undefined
  const third = Math.max(1, Math.floor(lows.length / 3))
  const firstBytes = median(lows.slice(0, third).map((low) => low.lowBytes))
  const lastBytes = median(lows.slice(-third).map((low) => low.lowBytes))
  return {
    windows: lows.length,
    firstBytes,
    lastBytes,
    growthBytes: lastBytes - firstBytes,
    slopeBytesPerHour:
      slope(lows.map((low) => ({ x: low.startMs / 3_600_000, y: low.lowBytes }))) || 0,
  }
}

/** The fewest windows a heap trend is read from: three per third. */
export const MIN_HEAP_WINDOWS = 9

/** The heap growth allowed between the first and last third: whichever is larger. */
export interface HeapAllowance {
  readonly ratio: number
  readonly floorBytes: number
}

/** The default allowance: a quarter of the starting low point, or 32 MiB. */
export const DEFAULT_HEAP_ALLOWANCE: HeapAllowance = { ratio: 0.25, floorBytes: 32 * 1024 * 1024 }

/** The bytes of growth `trend` is allowed. */
export const allowedGrowth = (trend: HeapTrend, allowance: HeapAllowance): number =>
  Math.max(trend.firstBytes * allowance.ratio, allowance.floorBytes)

/** One gate's outcome. */
export interface GateOutcome {
  readonly name: string
  readonly passed: boolean
  readonly detail: string
}

/** Everything the verdict is read from. */
export interface SoakEvidence {
  readonly readings: readonly Reading[]
  readonly warmupMs: number
  /** The windows the heap low points are taken over. */
  readonly windowMs: number
  /** Readings inside this span are left out of the heap trend: the stall and its aftermath. */
  readonly stall: { readonly fromMs: number; readonly toMs: number } | undefined
  readonly allowance: HeapAllowance
  /** The most runs one automation may hold unfinished: the waiting cap plus its running slots. */
  readonly unfinishedCeiling: number
  readonly refusedWrites: number
  readonly failedRuns: number
  /** Answers of status 500 and above other than 503, from every driver. */
  readonly serverErrors: number
  /** Runs completed per cron automation, and the fewest each must have completed. */
  readonly cronCompleted: Readonly<Record<string, number>>
  readonly cronFloor: number
  /** Answers below 300 per driver, and the fewest each must have had. */
  readonly driverOk: Readonly<Record<string, number>>
  readonly driverFloor: number
  /** Whether a write was admitted after the stall; `undefined` when no stall was injected. */
  readonly writeAfterStall: boolean | undefined
}

const MIB = 1024 * 1024

/** Bytes as MiB with one decimal. */
export const mib = (bytes: number): string => `${(bytes / MIB).toFixed(1)} MiB`

/** The gates of one soak. A broken instrument (too few readings) fails rather than passes. */
export const judge = (evidence: SoakEvidence): readonly GateOutcome[] => {
  const inStall = (atMs: number): boolean =>
    evidence.stall !== undefined && atMs >= evidence.stall.fromMs && atMs < evidence.stall.toMs
  const trend = heapTrend(
    heapLows(evidence.readings, evidence.windowMs, evidence.warmupMs, inStall)
  )
  const heapGate: GateOutcome =
    trend === undefined
      ? {
          name: 'heap low points',
          passed: false,
          detail: `fewer than ${String(MIN_HEAP_WINDOWS)} windows after the warm-up: the run was too short to read a trend`,
        }
      : {
          name: 'heap low points',
          passed: trend.growthBytes <= allowedGrowth(trend, evidence.allowance),
          detail: `${mib(trend.firstBytes)} -> ${mib(trend.lastBytes)} (${trend.growthBytes >= 0 ? '+' : ''}${mib(trend.growthBytes)}, allowed +${mib(allowedGrowth(trend, evidence.allowance))}) over ${String(trend.windows)} windows`,
        }
  const peakUnfinished = evidence.readings.reduce(
    (peak, reading) => Math.max(peak, ...Object.values(reading.unfinished), 0),
    0
  )
  const starved = (counts: Readonly<Record<string, number>>, floor: number): readonly string[] =>
    Object.entries(counts)
      .filter(([, count]) => count < floor)
      .map(([name, count]) => `${name} ${String(count)}`)
  const starvedCrons = starved(evidence.cronCompleted, evidence.cronFloor)
  const starvedDrivers = starved(evidence.driverOk, evidence.driverFloor)
  return [
    heapGate,
    {
      name: 'unfinished runs',
      passed: peakUnfinished <= evidence.unfinishedCeiling,
      detail: `peak ${String(peakUnfinished)} for one automation (ceiling ${String(evidence.unfinishedCeiling)})`,
    },
    {
      name: 'refused writes',
      passed: evidence.refusedWrites === 0,
      detail: `${String(evidence.refusedWrites)} "[server-presence] a write was refused" line(s)`,
    },
    {
      name: 'failed runs',
      passed: evidence.failedRuns === 0,
      detail: `${String(evidence.failedRuns)} run(s) failed, exhausted or timed out`,
    },
    {
      name: 'server errors',
      passed: evidence.serverErrors === 0,
      detail: `${String(evidence.serverErrors)} answer(s) of 500 or more other than 503`,
    },
    {
      name: 'load happened',
      passed:
        Object.keys(evidence.cronCompleted).length > 0 &&
        starvedCrons.length === 0 &&
        starvedDrivers.length === 0,
      detail:
        starvedCrons.length + starvedDrivers.length === 0
          ? `every cron completed at least ${String(evidence.cronFloor)} runs, every driver had ${String(evidence.driverFloor)} answers`
          : `below the floor: ${[...starvedCrons, ...starvedDrivers].join(', ')}`,
    },
    ...(evidence.writeAfterStall === undefined
      ? []
      : [
          {
            name: 'write after the stall',
            passed: evidence.writeAfterStall,
            detail: evidence.writeAfterStall
              ? 'a webhook run wrote and completed after the main thread was let go'
              : 'no write was admitted after the main thread was let go',
          },
        ]),
  ]
}
