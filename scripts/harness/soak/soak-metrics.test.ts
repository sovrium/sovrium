/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_WAITING_RUNS } from '@/presentation/api/automations/webhook-admission'
import {
  DEFAULT_HEAP_ALLOWANCE,
  MIN_HEAP_WINDOWS,
  cpuShares,
  heapLows,
  heapTrend,
  judge,
  parseExposition,
  quantile,
  readingOf,
  slope,
  valueOf,
  type Reading,
  type SoakEvidence,
} from './soak-metrics'

const MIB = 1024 * 1024

const EXPOSITION = [
  '# HELP runtime_heap_size JavaScript heap kept after the last garbage collection, in bytes.',
  '# TYPE runtime_heap_size gauge',
  'runtime_heap_size{unit="By"} 52428800',
  'runtime_heap_capacity{unit="By"} 83886080',
  'process_memory_rss{unit="By"} 209715200',
  'process_cpu_time_total{state="user",unit="s"} 12.5',
  'process_cpu_time_total{state="system",unit="s"} 2.5',
  'runtime_eventloop_delay{quantile="0.5",unit="s"} 0.001',
  'runtime_eventloop_delay{quantile="0.9",unit="s"} 0.002',
  'runtime_eventloop_delay{quantile="0.99",unit="s"} 0.01',
  'runtime_eventloop_delay{quantile="1",unit="s"} 0.62',
  'http_server_request_duration_bucket{le="+Inf"} 7',
  '',
].join('\n')

const reading = (atMs: number, heapBytes: number, extra: Partial<Reading> = {}): Reading => ({
  atMs,
  heapBytes,
  heapCapacityBytes: heapBytes * 2,
  rssBytes: heapBytes * 4,
  cpuSeconds: atMs / 10_000,
  gcCpuSeconds: undefined,
  delay: { p50: 0.001, p90: 0.002, p99: 0.01, max: 0.02 },
  unfinished: {},
  ...extra,
})

/** One reading every 5 s for `minutes`, the heap a saw-tooth over `base(t)`. */
const series = (minutes: number, base: (atMs: number) => number): readonly Reading[] =>
  Array.from({ length: (minutes * 60_000) / 5000 }, (_, i) => {
    const atMs = i * 5000
    return reading(atMs, base(atMs) + (i % 6) * 4 * MIB)
  })

const evidenceOf = (
  readings: readonly Reading[],
  over: Partial<SoakEvidence> = {}
): SoakEvidence => ({
  readings,
  warmupMs: 60_000,
  windowMs: 60_000,
  stall: undefined,
  allowance: DEFAULT_HEAP_ALLOWANCE,
  unfinishedCeiling: 105,
  refusedWrites: 0,
  failedRuns: 0,
  serverErrors: 0,
  cronCompleted: { 'tick-01': 300 },
  cronFloor: 240,
  driverOk: { 'order-paid': 300 },
  driverFloor: 240,
  writeAfterStall: true,
  ...over,
})

const gate = (evidence: SoakEvidence, name: string) =>
  judge(evidence).find((outcome) => outcome.name === name)

describe('parseExposition', () => {
  test('reads names, labels and values, skipping comments and blank lines', () => {
    const samples = parseExposition(EXPOSITION)
    expect(valueOf(samples, 'runtime_heap_size')).toBe(50 * MIB)
    expect(valueOf(samples, 'process_cpu_time_total', { state: 'system' })).toBe(2.5)
    expect(valueOf(samples, 'runtime_eventloop_delay', { quantile: '1' })).toBe(0.62)
    expect(valueOf(samples, 'http_server_request_duration_bucket', { le: '+Inf' })).toBe(7)
    expect(valueOf(samples, 'no_such_family')).toBeUndefined()
  })
})

describe('readingOf', () => {
  test('sums the CPU states and reads every delay quantile', () => {
    const result = readingOf(parseExposition(EXPOSITION), 1000, { 'tick-01': 2 })
    expect('missing' in result).toBe(false)
    if ('missing' in result) return
    expect(result.cpuSeconds).toBe(15)
    expect(result.delay).toEqual({ p50: 0.001, p90: 0.002, p99: 0.01, max: 0.62 })
    expect(result.gcCpuSeconds).toBeUndefined()
    expect(result.unfinished).toEqual({ 'tick-01': 2 })
  })

  test('names the families a server without the runtime figures lacks', () => {
    const result = readingOf(parseExposition('http_server_request_count_total 3\n'), 0, {})
    expect(result).toEqual({
      missing: [
        'runtime_heap_size',
        'runtime_heap_capacity',
        'process_memory_rss',
        'process_cpu_time_total',
        'runtime_eventloop_delay',
      ],
    })
  })
})

describe('the arithmetic', () => {
  test('quantile is nearest rank and NaN for nothing', () => {
    expect(quantile([5, 1, 4, 2, 3], 0.5)).toBe(3)
    expect(quantile([5, 1, 4, 2, 3], 0.99)).toBe(5)
    expect(quantile([], 0.5)).toBeNaN()
  })

  test('slope fits a straight line and is 0 for one point', () => {
    expect(slope([0, 1, 2, 3].map((x) => ({ x, y: 2 * x + 1 })))).toBeCloseTo(2)
    expect(slope([{ x: 1, y: 9 }])).toBe(0)
  })

  test('cpuShares is CPU seconds over wall seconds between readings', () => {
    const shares = cpuShares([
      reading(0, 1, { cpuSeconds: 1 }),
      reading(10_000, 1, { cpuSeconds: 6 }),
    ])
    expect(shares).toEqual([{ atMs: 10_000, share: 0.5 }])
    expect(cpuShares([reading(0, 1), reading(5000, 1)], (r) => r.gcCpuSeconds)).toEqual([])
  })

  test('heapLows keeps the lowest reading of each window after the warm-up, outside the exclusion', () => {
    const readings = [
      reading(30_000, 999 * MIB),
      reading(60_000, 50 * MIB),
      reading(90_000, 40 * MIB),
      reading(120_000, 70 * MIB),
      reading(150_000, 10 * MIB),
    ]
    expect(heapLows(readings, 60_000, 60_000)).toEqual([
      { startMs: 60_000, lowBytes: 40 * MIB },
      { startMs: 120_000, lowBytes: 10 * MIB },
    ])
    expect(heapLows(readings, 60_000, 60_000, (atMs) => atMs === 150_000)).toEqual([
      { startMs: 60_000, lowBytes: 40 * MIB },
      { startMs: 120_000, lowBytes: 70 * MIB },
    ])
  })

  test('heapTrend reads no trend under the minimum of windows', () => {
    const lows = Array.from({ length: MIN_HEAP_WINDOWS - 1 }, (_, i) => ({
      startMs: i * 60_000,
      lowBytes: 50 * MIB,
    }))
    expect(heapTrend(lows)).toBeUndefined()
  })
})

describe('judge', () => {
  test('a flat saw-tooth heap passes every gate', () => {
    const outcomes = judge(evidenceOf(series(20, () => 60 * MIB)))
    expect(outcomes.filter((outcome) => !outcome.passed)).toEqual([])
  })

  test('a heap whose low points climb fails, though every reading also climbs back down', () => {
    const leaking = series(20, (atMs) => 60 * MIB + (atMs / 60_000) * 3 * MIB)
    const outcome = gate(evidenceOf(leaking), 'heap low points')
    expect(outcome?.passed).toBe(false)
    expect(outcome?.detail).toContain('allowed +32.0 MiB')
  })

  test('the stall span is left out of the heap trend', () => {
    const spiked = series(20, (atMs) => (atMs >= 600_000 && atMs < 720_000 ? 400 : 60) * MIB)
    expect(gate(evidenceOf(spiked), 'heap low points')?.passed).toBe(true)
    const late = series(20, (atMs) => (atMs >= 840_000 ? 400 : 60) * MIB)
    expect(
      gate(evidenceOf(late, { stall: { fromMs: 840_000, toMs: 1_200_000 } }), 'heap low points')
        ?.passed
    ).toBe(true)
    expect(gate(evidenceOf(late), 'heap low points')?.passed).toBe(false)
  })

  test('a run too short for a trend fails rather than passes', () => {
    const outcome = gate(evidenceOf(series(4, () => 60 * MIB)), 'heap low points')
    expect(outcome?.passed).toBe(false)
    expect(outcome?.detail).toContain('too short')
  })

  test('the counts each fail their gate', () => {
    const readings = series(20, () => 60 * MIB)
    const overCap = readings.map((r, i) =>
      i === 50 ? { ...r, unfinished: { 'ingest-logs': 106 } } : r
    )
    expect(gate(evidenceOf(overCap), 'unfinished runs')?.passed).toBe(false)
    expect(gate(evidenceOf(readings, { refusedWrites: 1 }), 'refused writes')?.passed).toBe(false)
    expect(gate(evidenceOf(readings, { failedRuns: 2 }), 'failed runs')?.passed).toBe(false)
    expect(gate(evidenceOf(readings, { serverErrors: 1 }), 'server errors')?.passed).toBe(false)
    expect(
      gate(evidenceOf(readings, { writeAfterStall: false }), 'write after the stall')?.passed
    ).toBe(false)
  })

  test('a soak that ran no load fails its floor', () => {
    const readings = series(20, () => 60 * MIB)
    expect(gate(evidenceOf(readings, { cronCompleted: {} }), 'load happened')?.passed).toBe(false)
    const starved = gate(evidenceOf(readings, { driverOk: { 'order-paid': 12 } }), 'load happened')
    expect(starved?.passed).toBe(false)
    expect(starved?.detail).toContain('order-paid 12')
  })

  test('no stall injected means no stall gate', () => {
    const outcomes = judge(
      evidenceOf(
        series(20, () => 60 * MIB),
        { writeAfterStall: undefined }
      )
    )
    expect(outcomes.map((outcome) => outcome.name)).not.toContain('write after the stall')
  })
})

describe('the ceiling the soak gates waiting runs at', () => {
  test('is the waiting cap the server enforces plus the default running slots', async () => {
    const { UNFINISHED_CEILING } = await import('./soak')
    expect(UNFINISHED_CEILING).toBe(MAX_WAITING_RUNS + 5)
  })
})
