/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  compareToBaseline,
  FLOOR_MS,
  isBenchFile,
  readAssertions,
  readBenchGate,
  runUnitWallClockBounds,
} from './check-unit-wall-clock-bounds'

const dir = mkdtempSync(join(tmpdir(), 'sovrium-unit-wall-clock-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const source = (name: string, text: string): string => {
  const path = join(dir, name)
  writeFileSync(path, text)
  return path
}

const bounds = (text: string): readonly (number | undefined)[] =>
  readAssertions('probe.test.ts', text).map((assertion) => assertion.boundMs)

describe('readAssertions', () => {
  test('reads a direct clock subtraction and its literal bound', () => {
    const [assertion] = readAssertions(
      'probe.test.ts',
      "test('quick', () => {\n  const s = performance.now()\n  expect(performance.now() - s).toBeLessThan(10)\n})\n"
    )
    expect(assertion).toEqual({ line: 3, test: 'quick', boundMs: 10, finding: true })
  })

  test('resolves duration variables, same-file constants and arithmetic', () => {
    expect(
      bounds(
        [
          'const BUDGET_MS = 250 * 2',
          "test('t', () => {",
          '  const started = Date.now()',
          '  const elapsed = Date.now() - started',
          '  expect(elapsed).toBeLessThanOrEqual(BUDGET_MS + 100)',
          '})',
        ].join('\n')
      )
    ).toEqual([600])
  })

  test('converts nanoseconds and literal divisors to milliseconds', () => {
    expect(
      bounds(
        [
          "test('t', () => {",
          '  const s = Bun.nanoseconds()',
          '  expect((Bun.nanoseconds() - s) / 1e6).toBeLessThan(50)',
          '  expect(Bun.nanoseconds() - s).toBeLessThan(3e9)',
          '  expect((performance.now() - s) / 1000).toBeLessThan(2)',
          '})',
        ].join('\n')
      )
    ).toEqual([50, 3000, 2000])
  })

  test('follows a timer helper through another helper and a destructured result', () => {
    const text = [
      'const timed = (f: () => void) => { const s = performance.now(); f(); return { ms: performance.now() - s } }',
      'const fastest = () => timed(() => {})',
      "test('t', () => {",
      '  const run = fastest()',
      '  const { ms } = fastest()',
      '  expect(run.ms).toBeLessThan(20)',
      '  expect(ms).toBeLessThan(5000)',
      '})',
    ].join('\n')
    expect(bounds(text)).toEqual([20, 5000])
  })

  test('an unevaluable bound is a finding with no figure', () => {
    const [assertion] = readAssertions(
      'probe.test.ts',
      "test('t', () => { for (const b of [1]) { const s = Date.now(); expect(Date.now() - s).toBeLessThan(b) } })"
    )
    expect(assertion?.boundMs).toBeUndefined()
    expect(assertion?.finding).toBe(true)
  })

  test(`a bound at ${FLOOR_MS} ms or above is recorded but is not a finding`, () => {
    const found = readAssertions(
      'probe.test.ts',
      `test('t', () => { const s = Date.now(); expect(Date.now() - s).toBeLessThan(${FLOOR_MS}) })`
    )
    expect(found.map((assertion) => assertion.finding)).toEqual([false])
  })

  test('ignores a count, a timestamp and a file that reads no clock', () => {
    expect(
      bounds(
        "test('t', () => { const started = performance.now(); expect(started).toBeLessThan(5); expect(steps()).toBeLessThan(5) })"
      )
    ).toEqual([])
    expect(bounds("test('t', () => { const ms = 3; expect(ms).toBeLessThan(5) })")).toEqual([])
  })

  test('ignores a clock read inside a string', () => {
    expect(
      bounds("test('t', () => { expect('performance.now() - s'.length).toBeLessThan(5) })")
    ).toEqual([])
  })
})

describe('readBenchGate', () => {
  test('a describe and a test behind an env const or an inline env read are gated', () => {
    expect(
      readBenchGate(
        'x-bench.test.ts',
        [
          "const BENCH = Boolean(process.env['RUN_X_BENCH'])",
          "describe.skipIf(!BENCH)('b', () => {})",
          "test.skipIf(!Bun.env.RUN_Y_BENCH)('t', () => {})",
          'afterAll(() => {})',
        ].join('\n')
      )
    ).toEqual({ gated: true, flags: ['RUN_X_BENCH', 'RUN_Y_BENCH'] })
  })

  test('one ungated registration, a non-env flag, or no registration is not gated', () => {
    const ungated = readBenchGate(
      'x-bench.test.ts',
      "const BENCH = Boolean(process.env['RUN_X_BENCH'])\ndescribe.skipIf(!BENCH)('b', () => {})\ndescribe('a', () => {})\n"
    )
    expect(ungated).toEqual({
      gated: false,
      reason: 'line 3: a top-level describe(…) not skipped unless an env flag is set',
    })
    expect(
      readBenchGate('x-bench.test.ts', "const ON = true\ntest.skipIf(!ON)('t', () => {})\n").gated
    ).toBe(false)
    expect(
      readBenchGate('x-bench.test.ts', "test.skipIf(BENCH)('inverted', () => {})\n").gated
    ).toBe(false)
    expect(readBenchGate('x-bench.test.ts', 'const a = 1\n').gated).toBe(false)
  })

  test('only a `-bench.test.ts(x)` name is a bench', () => {
    expect(
      ['a-bench.test.ts', 'a-bench.test.tsx', 'bench.test.ts', 'a-bench.ts'].map(isBenchFile)
    ).toEqual([true, true, false, false])
  })
})

describe('compareToBaseline', () => {
  test('a rise and a newcomer fail; a fall is slack', () => {
    expect(compareToBaseline({ a: 2, b: 1, c: 0 }, { a: 1, c: 3 })).toEqual({
      rises: [
        { file: 'a', frozen: 1, now: 2 },
        { file: 'b', frozen: 0, now: 1 },
      ],
      slack: 3,
    })
  })
})

describe('runUnitWallClockBounds', () => {
  const tight = source(
    'tight.test.ts',
    "test('t', () => { const s = Date.now(); expect(Date.now() - s).toBeLessThan(10) })\n"
  )
  const baselinePath = join(dir, 'baseline.json')

  test('freezes, holds, and refuses to raise', () => {
    rmSync(baselinePath, { force: true })
    expect(runUnitWallClockBounds({ files: [tight], baselinePath, rewriteBaseline: true }).ok).toBe(
      true
    )
    const frozen = JSON.parse(readFileSync(baselinePath, 'utf8')) as Record<string, number>
    expect(Object.values(frozen)).toEqual([1])
    expect(runUnitWallClockBounds({ files: [tight], baselinePath }).ok).toBe(true)

    writeFileSync(
      tight,
      "test('t', () => { const s = Date.now(); expect(Date.now() - s).toBeLessThan(10); expect(Date.now() - s).toBeLessThan(20) })\n"
    )
    const risen = runUnitWallClockBounds({ files: [tight], baselinePath })
    expect(risen.ok).toBe(false)
    expect(risen.report).toContain('1 -> 2')
    expect(risen.report).toContain('line 1: 20 ms')
    expect(runUnitWallClockBounds({ files: [tight], baselinePath, rewriteBaseline: true }).ok).toBe(
      false
    )
  })

  test('a gated bench is exempt and named; an ungated one fails', () => {
    const body =
      "describe.skipIf(!BENCH)('b', () => { test('t', () => { const s = Date.now(); expect(Date.now() - s).toBeLessThan(5) }) })\n"
    const gated = source(
      'gated-bench.test.ts',
      `const BENCH = Boolean(process.env['RUN_G_BENCH'])\n${body}`
    )
    const ungated = source('ungated-bench.test.ts', `const BENCH = true\n${body}`)
    const benchBaseline = join(dir, 'bench-baseline.json')
    writeFileSync(benchBaseline, '{}\n')

    const exempt = runUnitWallClockBounds({ files: [gated], baselinePath: benchBaseline })
    expect(exempt.ok).toBe(true)
    expect(exempt.findings).toBe(0)
    expect(Object.values(exempt.census.benches)).toEqual([['RUN_G_BENCH']])

    const failed = runUnitWallClockBounds({ files: [ungated], baselinePath: benchBaseline })
    expect(failed.ok).toBe(false)
    expect(failed.findings).toBe(1)
    expect(failed.report).toContain('named as an opt-in bench are not env-gated')
  })

  test(
    'the real tree sits at or below its committed baseline',
    () => {
      const outcome = runUnitWallClockBounds()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
