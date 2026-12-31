/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  REGRESSION_SPLIT_BASELINE,
  censusFile,
  compareBaseline,
  parseMarker,
  refreezeSplitBaseline,
  runRegressionSplitCensus,
} from './regression-split-census'

const reg = (id: string) => `test('${id}: x', { tag: ['@regression'] }, async () => {})\n`
const spec = (id: string, fixme = false) =>
  `test${fixme ? '.fixme' : ''}('${id}: y', { tag: ['@spec'] }, async () => {})\n`

describe('parseMarker', () => {
  test('the three reasons', () => {
    expect(parseMarker('red-rollup A-B-021, A-B-022 — pinned until green')).toEqual({
      reason: 'red-rollup',
      ids: ['A-B-021', 'A-B-022'],
    })
    expect(parseMarker('suite-perf 127s — one test would pass 120 s')).toEqual({
      reason: 'suite-perf',
      ids: [],
    })
    expect(parseMarker('dialect — sqlite only')).toEqual({ reason: 'dialect', ids: [] })
  })

  test('unknown reason, missing detail, empty text', () => {
    expect(parseMarker('flaky — sometimes')).toContain('unknown reason')
    expect(parseMarker('suite-perf — slow')).toContain('no measured duration')
    expect(parseMarker('red-rollup — waiting')).toContain('names no id')
    expect(parseMarker('dialect — ')).toContain('empty text')
    expect(parseMarker('dialect')).toContain('no " — <text>"')
  })
})

describe('censusFile', () => {
  test('one regression: nothing to count', () => {
    expect(censusFile('f', reg('A-B-REGRESSION'))).toMatchObject({
      sites: 1,
      unmarked: 0,
      findings: [],
    })
  })

  test('an unmarked sibling counts; a marked one does not', () => {
    const src = `${reg('A-B-REGRESSION')}${reg('A-B-REGRESSION-2')}// REGRESSION-SPLIT: dialect — postgres only\n${reg('A-B-REGRESSION-3')}`
    expect(censusFile('f', src)).toMatchObject({ sites: 3, marked: 1, unmarked: 1 })
  })

  test('the marker must sit on the line DIRECTLY above', () => {
    const src = `${reg('A-B-REGRESSION')}// REGRESSION-SPLIT: dialect — postgres only\n\n${reg('A-B-REGRESSION-2')}`
    expect(censusFile('f', src).unmarked).toBe(1)
  })

  test('a red-rollup still pinned by a fixme is fine; all green is fold-now; an absent id is reported', () => {
    const pinned = `${spec('A-B-021', true)}${reg('A-B-REGRESSION')}// REGRESSION-SPLIT: red-rollup A-B-021 — waits for 021\n${reg('A-B-REGRESSION-2')}`
    expect(censusFile('f', pinned).findings).toEqual([])
    const green = pinned.replace("test.fixme('A-B-021", "test('A-B-021")
    expect(censusFile('f', green).findings.map((x) => x.kind)).toEqual(['fold-now'])
    const absent = `${reg('A-B-REGRESSION')}// REGRESSION-SPLIT: red-rollup A-B-099 — waits\n${reg('A-B-REGRESSION-2')}`
    expect(censusFile('f', absent).findings.map((x) => x.kind)).toEqual(['rollup-id-absent'])
  })

  test('a bad marker is a finding AND leaves the sibling unmarked', () => {
    const src = `${reg('A-B-REGRESSION')}// REGRESSION-SPLIT: because — reasons\n${reg('A-B-REGRESSION-2')}`
    const c = censusFile('f', src)
    expect(c.unmarked).toBe(1)
    expect(c.findings.map((x) => x.kind)).toEqual(['bad-marker'])
  })

  test('the legacy SUITE-PERF header covers its whole file', () => {
    const src = `// SUITE-PERF: split 2026-05-15\n${reg('A-B-REGRESSION')}${reg('A-B-REGRESSION-2')}${reg('A-B-REGRESSION-3')}`
    expect(censusFile('f', src)).toMatchObject({ marked: 2, unmarked: 0 })
  })

  test('an eachDialect block counts once', () => {
    const src = `eachDialect('x', (d) => {\n  ${reg('A-B-REGRESSION')}})\n`
    expect(censusFile('f', src).sites).toBe(1)
  })
})

/** A census row with `unmarked` siblings beyond the first. */
const at = (file: string, unmarked: number) => ({
  file,
  sites: unmarked + 1,
  marked: 0,
  unmarked,
  findings: [],
})

describe('compareBaseline — drain-only', () => {
  test('below or at the baseline passes; above fails; a new file fails', () => {
    expect(compareBaseline([at('a', 2)], { a: 3 })).toEqual([])
    expect(compareBaseline([at('a', 3)], { a: 3 })).toEqual([])
    expect(compareBaseline([at('a', 4)], { a: 3 }).map((f) => f.kind)).toEqual(['baseline'])
    expect(compareBaseline([at('b', 1)], { a: 3 }).map((f) => f.kind)).toEqual([
      'unmarked',
      'baseline',
    ])
  })

  test('a file drained to 0 must be pruned; no baseline enforces bare', () => {
    expect(compareBaseline([at('a', 0)], { a: 2 }).map((f) => f.message)).toEqual([
      expect.stringContaining('prune it'),
    ])
    expect(compareBaseline([at('a', 1)], undefined).map((f) => f.kind)).toEqual(['unmarked'])
  })
})

describe('refreezeSplitBaseline', () => {
  test('only ever shrinks, never adds a file, and deletes itself when empty', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-split-baseline-'))
    try {
      const path = join(root, REGRESSION_SPLIT_BASELINE)
      mkdirSync(dirname(path), { recursive: true })
      expect(refreezeSplitBaseline([at('a', 1), at('b', 5)], { a: 3 }, root)).toBe(1)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 1 })
      expect(refreezeSplitBaseline([at('a', 9)], { a: 1 }, root)).toBe(1)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 1 })
      expect(refreezeSplitBaseline([at('a', 0)], { a: 1 }, root)).toBe(0)
      expect(existsSync(path)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the real tree', () => {
  // Walks the real `specs/` tree, so it needs headroom on a loaded CI runner.
  test(
    'passes against the committed baseline, with its census line',
    () => {
      const r = runRegressionSplitCensus()
      expect(r.findings).toEqual([])
      expect(r.census).toMatch(
        /^\d+ files with >1 regression, \d+ call sites, \d+ marked, \d+ baselined/
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a fixture tree under the floors throws instead of reporting clean', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-split-floor-'))
    try {
      mkdirSync(join(root, 'specs'), { recursive: true })
      writeFileSync(join(root, 'specs', 'a.spec.ts'), reg('A-B-REGRESSION'))
      expect(() => runRegressionSplitCensus(root)).toThrow(/under the floors/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
