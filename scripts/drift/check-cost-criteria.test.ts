/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COST_CRITERIA_TRIGGERS,
  costCriteriaNote,
  costCriteriaTriggersHit,
  isCostCountingSpec,
} from '../lib/cost-criteria'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { countsByFile, runCostCriteria, scanSource, staleTriggers } from './check-cost-criteria'

const FILE = 'specs/records-api/probe.spec.ts'
const READER = "const costOf = (r) => Number(r.headers()['x-sovrium-db-queries'])\n"

const lines = (source: string): readonly number[] =>
  scanSource(FILE, source).findings.map((finding) => finding.line)

describe('scanSource', () => {
  test('flags the shape AGGREGATE-007 had: a warm-up, then two header reads compared', () => {
    const source =
      READER +
      'await bySource()\nconst small = await bySource()\nconst large = await bySource()\n' +
      'expect(costOf(large)).toBe(costOf(small))\n'
    expect(lines(source)).toEqual([5])
  })

  test('follows a reader through a helper, to a fixpoint', () => {
    const source =
      READER +
      'const readCost = async (p) => ({ queries: costOf(await p.get()) })\n' +
      'const measure = async (p) => readCost(p)\n' +
      'const two = await measure(a)\nconst ten = await measure(b)\n' +
      'expect(ten.queries).not.toEqual(two.queries)\n'
    expect(lines(source)).toEqual([6])
  })

  test('live with live and again with again are clear; live with again is not', () => {
    const source =
      READER +
      'const small = { live: costOf(a) }\nconst large = { live: costOf(b) }\n' +
      'expect(large.live.queries).toBe(small.live.queries)\n' +
      'expect(large.again.rows).toBe(small.again.rows)\n' +
      'expect(large.again.queries).toBe(small.live.queries)\n'
    expect(lines(source)).toEqual([6])
  })

  test('a function declaration named *LiveThenAgain is the measurement itself', () => {
    const source =
      READER + 'async function batchLiveThenAgain() {\n  expect(costOf(b)).toBe(costOf(a))\n}\n'
    expect(lines(source)).toEqual([])
  })

  test('a marker with a reason clears the site; a bare marker does not', () => {
    const marked = `${READER}// cost-compare: uncached -- a write is never kept\nexpect(costOf(b)).toBe(costOf(a))\n`
    const bare = `${READER}// cost-compare: uncached\nexpect(costOf(b)).toBe(costOf(a))\n`
    expect(lines(marked)).toEqual([])
    expect(lines(bare)).toEqual([3])
  })

  test('absolute counts, answers and database rows are not costs compared', () => {
    const source =
      READER +
      'expect(costOf(r)).toBe(3)\n' +
      'const hit = costOf(x)\nexpect(other.body).toEqual(hit.body)\n' +
      'const after = await executeQuery(q)\nexpect(after.rows).toEqual(before.rows)\n'
    expect(lines(source)).toEqual([])
  })

  test('counts every expect comparison it read, finding or not', () => {
    expect(scanSource(FILE, 'expect(a).toBe(b)\nexpect(c).toEqual(1)\nfoo(a)').expects).toBe(2)
  })
})

describe('the trigger list and the note', () => {
  test('a directory trigger covers its files; a file trigger only itself', () => {
    expect(
      costCriteriaTriggersHit([
        'src/infrastructure/server/cache/read-set-cache-live.ts',
        'src/presentation/api/tables/kept-read.ts',
        'src/presentation/api/tables/kept-read.test.ts',
        'docs/architecture/e2e-scope.md',
      ])
    ).toEqual([
      'src/infrastructure/server/cache/read-set-cache-live.ts',
      'src/presentation/api/tables/kept-read.ts',
    ])
  })

  test('no note for a change that touches no trigger', () => {
    expect(costCriteriaNote(['scripts/lib/format.ts'])).toBeUndefined()
    expect(costCriteriaNote(['src/application/use-cases/tables/run-batch-reads.ts'])).toContain(
      'COST CRITERIA:'
    )
  })

  test('a change that only edits a cost-counting spec file still gets its line', () => {
    const spec = 'specs/pages/data-loading/page-data-plan.spec.ts'
    expect(costCriteriaNote(['docs/user-stories/x.md', spec])).toBeUndefined()
    const note = costCriteriaNote(['docs/user-stories/x.md', spec], [spec])
    expect(note).toContain('COST CRITERIA:')
    expect(note).toContain(`bun test:e2e -- ${spec}`)
    // A source trigger wins: the whole corpus is owed, which covers the edited file.
    expect(
      costCriteriaNote(['src/application/use-cases/tables/run-batch-reads.ts', spec], [spec])
    ).toContain('check-cost-criteria.ts --files')
  })

  test('a trigger that does not exist is stale', () => {
    const present = new Set(COST_CRITERIA_TRIGGERS.slice(1))
    expect(staleTriggers((path) => present.has(path))).toEqual(COST_CRITERIA_TRIGGERS.slice(0, 1))
  })

  test('the fixture and @perf trees are not criteria', () => {
    const source = "headers['x-sovrium-db-queries']"
    expect(isCostCountingSpec('specs/records-api/a.spec.ts', source)).toBe(true)
    expect(isCostCountingSpec('specs/fixtures/self-test/a.spec.ts', source)).toBe(false)
    expect(isCostCountingSpec('specs/records-api/a.spec.ts', 'nothing')).toBe(false)
  })
})

test('countsByFile groups findings', () => {
  expect(
    countsByFile([
      { file: 'a', line: 1, text: '' },
      { file: 'a', line: 2, text: '' },
      { file: 'b', line: 1, text: '' },
    ])
  ).toEqual({ a: 2, b: 1 })
})

test(
  'the real tree is within its baseline and every trigger exists',
  () => {
    expect(runCostCriteria().ok).toBe(true)
  },
  REAL_TREE_TEST_TIMEOUT_MS
)
