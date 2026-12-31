/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the load tier's pure statistics.
 *
 * These matter more than usual because the tier GATES NOTHING: no downstream
 * assertion will ever contradict a wrong number here, so a percentile off by
 * one index would print a plausible figure forever. The properties pinned
 * below are the ones whose failure is invisible in the output.
 */

import { describe, expect, test } from 'bun:test'
import {
  compareDialects,
  percentile,
  rankScenarios,
  renderMarkdownReport,
  summarizeScenario,
  type ScenarioResult,
} from './load-statistics'

const result = (scenario: string, dialect: 'sqlite' | 'postgres', p99: number): ScenarioResult => ({
  scenario,
  dialect,
  clients: 4,
  requests: 100,
  errors: 0,
  wallMs: 1000,
  throughputRps: 100,
  p50: p99 / 2,
  p95: p99 * 0.9,
  p99,
})

describe('percentile', () => {
  test('nearest-rank returns an OBSERVED value, never an interpolation', () => {
    // 1..10: p50 is the 5th value by nearest rank. An interpolating method
    // would answer 5.5 — a latency no request had.
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(percentile(sorted, 0.5)).toBe(5)
    expect(sorted).toContain(percentile(sorted, 0.95))
  })

  test('p99 of 100 samples is the 99th, not the 100th — off-by-one guard', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(percentile(sorted, 0.99)).toBe(99)
    expect(percentile(sorted, 1)).toBe(100)
  })

  test('an empty sample set yields 0 rather than NaN', () => {
    // NaN would render as "NaN" in the summary table and read as a bug in the
    // app rather than as "this scenario completed nothing".
    expect(percentile([], 0.99)).toBe(0)
  })

  test('a single sample is every percentile of itself', () => {
    expect(percentile([7], 0.5)).toBe(7)
    expect(percentile([7], 0.99)).toBe(7)
    expect(percentile([7], 0)).toBe(7)
  })

  test('out-of-range quantiles clamp instead of indexing off the end', () => {
    expect(percentile([1, 2, 3], 5)).toBe(3)
    expect(percentile([1, 2, 3], -1)).toBe(1)
  })
})

describe('summarizeScenario', () => {
  test('throughput counts FAILED requests too', () => {
    // The load-bearing one. A refusal (429/401) is fast, so excluding errors
    // from throughput would make a fully-throttled run look like the fastest
    // run ever recorded — which is exactly how two development versions of
    // this harness reported success while measuring nothing.
    const summary = summarizeScenario('s', 'sqlite', 2, 1000, [
      { ms: 1, ok: false },
      { ms: 1, ok: false },
      { ms: 10, ok: true },
    ])
    expect(summary.requests).toBe(3)
    expect(summary.errors).toBe(2)
    expect(summary.throughputRps).toBe(3)
  })

  test('samples need not arrive sorted', () => {
    const summary = summarizeScenario('s', 'sqlite', 1, 1000, [
      { ms: 50, ok: true },
      { ms: 1, ok: true },
      { ms: 10, ok: true },
    ])
    expect(summary.p50).toBe(10)
    expect(summary.p99).toBe(50)
  })

  test('a zero-length window does not divide by zero', () => {
    expect(summarizeScenario('s', 'sqlite', 1, 0, [{ ms: 1, ok: true }]).throughputRps).toBe(0)
  })
})

describe('rankScenarios', () => {
  test('ranks by the baseline-relative tail, not by the raw p99', () => {
    // This is the property that makes the ranking survive CPU steal. The
    // postgres arm here is uniformly slower in absolute terms, yet its
    // scenario is proportionally CHEAPER against its own baseline — a raw-p99
    // sort would invert the conclusion.
    const results = [
      result('base', 'sqlite', 10),
      result('slow-relative', 'sqlite', 100), // 10.0x
      result('base', 'postgres', 50),
      result('fast-relative', 'postgres', 150), // 3.0x, but a bigger raw number
    ]
    const ranked = rankScenarios(results, 'base')
    expect(ranked[0]?.result.scenario).toBe('slow-relative')
    expect(ranked[0]?.baselineRatio).toBe(10)
    expect(ranked[1]?.result.scenario).toBe('fast-relative')
    expect(ranked[1]?.baselineRatio).toBe(3)
  })

  test('a baseline that measured nothing yields a null ratio sorted LAST', () => {
    // An unrankable row is not the worst offender. Sorting nulls first would
    // put a scenario nobody can interpret at the top of a target list.
    const ranked = rankScenarios(
      [result('base', 'sqlite', 0), result('unrankable', 'sqlite', 42)],
      'base'
    )
    expect(ranked.every((r) => r.baselineRatio === null)).toBe(true)
    expect(ranked.at(-1)?.baselineRatio).toBeNull()
  })

  test('each dialect is normalized against ITS OWN baseline', () => {
    const ranked = rankScenarios(
      [result('base', 'sqlite', 10), result('base', 'postgres', 20), result('x', 'postgres', 40)],
      'base'
    )
    // 40 / 20 (its own baseline), not 40 / 10 (the other dialect's).
    expect(ranked.find((r) => r.result.scenario === 'x')?.baselineRatio).toBe(2)
  })
})

describe('compareDialects', () => {
  test('reports SQLite over Postgres so >1 means SQLite has the longer tail', () => {
    const [comparison] = compareDialects([
      result('write', 'sqlite', 60),
      result('write', 'postgres', 30),
    ])
    expect(comparison?.ratio).toBe(2)
  })

  test('a dialect that was not measured yields null, never a bogus ratio', () => {
    // `--dialects sqlite` is a legitimate local invocation; it must not print
    // an infinite or zero ratio against a Postgres arm that never ran.
    const [comparison] = compareDialects([result('write', 'sqlite', 60)])
    expect(comparison?.postgresP99).toBe(0)
    expect(comparison?.ratio).toBeNull()
  })
})

describe('renderMarkdownReport', () => {
  const markdown = renderMarkdownReport(
    [result('base', 'sqlite', 10), result('write', 'sqlite', 100)],
    'base',
    { clients: 24, durationMs: 5000, startedAt: '2026-09-01T00:00:00.000Z' }
  )

  test('carries the do-not-trend warning into the OUTPUT, not just the source', () => {
    // The person about to misread two runs as a trend is reading the summary,
    // so the caveat has to travel with the numbers.
    expect(markdown).toContain('do not trend')
    expect(markdown).toContain('gates nothing')
  })

  test('renders one row per measured scenario', () => {
    expect(markdown).toContain('| write | sqlite |')
    expect(markdown).toContain('| base | sqlite |')
  })

  test('prints an unmeasured ratio as n/a rather than NaN or Infinity', () => {
    expect(markdown).toContain('n/a')
    expect(markdown).not.toContain('NaN')
    expect(markdown).not.toContain('Infinity')
  })
})
