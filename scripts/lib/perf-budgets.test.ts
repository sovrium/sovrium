/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BUDGETS_NOTE,
  budgetKey,
  budgetsPass,
  ceilingOf,
  describeVerdict,
  isBudgeted,
  isReportOnlyShape,
  judgeBudgets,
  pendingReturnsOf,
  ratchetBudgets,
  readPerfBudgets,
  type BudgetRow,
} from './perf-budgets'

const row = (overrides: Partial<BudgetRow>): BudgetRow => ({
  shape: 'portal-islands',
  scenario: 'load',
  dialect: 'sqlite',
  mode: 'counts',
  metric: 'api-requests-after-load',
  value: 6,
  unit: 'count',
  ...overrides,
})

const budgets = (ceilings: Record<string, number>) => ({ note: BUDGETS_NOTE, ceilings })

describe('what is budgeted', () => {
  test('costs in counts mode are; facts, timings and timed rows are not', () => {
    expect(isBudgeted(row({}))).toBe(true)
    expect(isBudgeted(row({ metric: 'kpi-refreshed' }))).toBe(false)
    expect(isBudgeted(row({ metric: 'islands' }))).toBe(false)
    expect(isBudgeted(row({ mode: 'timed', metric: 'api-requests' }))).toBe(false)
  })

  test("a plain read's statements are held, so the identity stamp shows as lowerable", () => {
    const read = { shape: 'raw-read', scenario: 'repeat-read' }
    expect(isBudgeted(row({ ...read, metric: 'sql-statements-record-read' }))).toBe(true)
    expect(isBudgeted(row({ ...read, metric: 'sql-statements-list-read' }))).toBe(true)
    expect(isBudgeted(row({ ...read, metric: 'record-read-p50', unit: 'ms' }))).toBe(false)
  })

  test("a bucket's listing and a file's download are held, each kind of file apart", () => {
    const files = { shape: 'bucket-files' }
    expect(
      isBudgeted(row({ ...files, scenario: 'listing', metric: 'sql-statements-file-listing' }))
    ).toBe(true)
    for (const scenario of ['download:conditioned', 'download:plain', 'download:signed-mark']) {
      expect(isBudgeted(row({ ...files, scenario, metric: 'sql-statements-file-download' }))).toBe(
        true
      )
    }
  })

  test('after a write only document loads are held: the re-reads race a realtime event', () => {
    const write = { scenario: 'write-refresh:dialog-form' }
    expect(isBudgeted(row({ ...write, metric: 'document-loads' }))).toBe(true)
    expect(isBudgeted(row({ ...write, metric: 'api-requests' }))).toBe(false)
    expect(isBudgeted(row({ ...write, metric: 'batched-rereads' }))).toBe(true)
    expect(isBudgeted(row({ ...write, metric: 'requests-after-answer' }))).toBe(false)
    expect(isBudgeted(row({ scenario: 'revisit', metric: 'answered-before-visible' }))).toBe(true)
    expect(isBudgeted(row({ scenario: 'two-contexts', metric: 'sql-statements-api' }))).toBe(false)
    expect(isBudgeted(row({ scenario: 'navigation', metric: 'api-requests' }))).toBe(true)
  })

  test("another user's burst holds what no event can move, and never the row frames", () => {
    const burst = { scenario: 'row-burst' }
    expect(isBudgeted(row({ ...burst, metric: 'connections-opened' }))).toBe(true)
    expect(isBudgeted(row({ ...burst, metric: 'resync-frames' }))).toBe(true)
    expect(isBudgeted(row({ ...burst, metric: 'sql-statements-writer' }))).toBe(true)
    expect(isBudgeted(row({ ...burst, metric: 'document-loads' }))).toBe(true)
    expect(isBudgeted(row({ ...burst, metric: 'row-frames' }))).toBe(false)
    expect(isBudgeted(row({ ...burst, metric: 'api-requests' }))).toBe(false)
    expect(isBudgeted(row({ ...burst, metric: 'sql-statements-api' }))).toBe(false)
  })

  test("a page load's read batches and reads ahead are held", () => {
    expect(isBudgeted(row({ metric: 'read-batches-after-load' }))).toBe(true)
    expect(isBudgeted(row({ metric: 'read-ahead-reads-after-load' }))).toBe(true)
  })

  test("a page's document statements are held on its warm load only", () => {
    // DEC-1670 point 37: gated warm, the cold count reported beside it.
    expect(isBudgeted(row({ metric: 'sql-statements-document-warm' }))).toBe(true)
    expect(isBudgeted(row({ metric: 'sql-statements-document-cold' }))).toBe(false)
    // The name without a load suffix is no metric.
    expect(isBudgeted(row({ metric: 'sql-statements-document' }))).toBe(false)
  })

  test('counts are held exactly; bytes to the next KiB plus one', () => {
    expect(ceilingOf({ ...row({}), value: 6 })).toBe(6)
    expect(ceilingOf({ ...row({ unit: 'bytes' }), value: 1025 })).toBe(3072)
    expect(ceilingOf({ ...row({ unit: 'bytes' }), value: 1024 })).toBe(2048)
  })
})

describe('judgeBudgets', () => {
  test('a value over its ceiling fails; at or under it passes', () => {
    const key = budgetKey(row({}))
    expect(budgetsPass(judgeBudgets([row({ value: 7 })], budgets({ [key]: 6 })))).toBe(false)
    expect(budgetsPass(judgeBudgets([row({ value: 6 })], budgets({ [key]: 6 })))).toBe(true)
  })

  test('a value under its ceiling is lowerable, and still passes', () => {
    const verdict = judgeBudgets([row({ value: 4 })], budgets({ [budgetKey(row({}))]: 6 }))
    expect(verdict.lowerable).toHaveLength(1)
    expect(budgetsPass(verdict)).toBe(true)
  })

  test('a metric with no ceiling, or no value, fails', () => {
    expect(budgetsPass(judgeBudgets([row({})], budgets({})))).toBe(false)
    const key = budgetKey(row({}))
    const verdict = judgeBudgets([row({ value: null })], budgets({ [key]: 6 }))
    expect(verdict.unmeasured).toHaveLength(1)
    expect(budgetsPass(verdict)).toBe(false)
  })

  test('a ceiling for an engine the run did not measure is not judged', () => {
    const elsewhere = budgetKey(row({ dialect: 'postgres' }))
    expect(budgetsPass(judgeBudgets([], budgets({ [elsewhere]: 1 })))).toBe(true)
  })
})

describe('ratchetBudgets', () => {
  test('lowers and admits, never raises', () => {
    const key = budgetKey(row({}))
    const other = budgetKey(row({ scenario: 'navigation' }))
    const next = ratchetBudgets(
      [row({ value: 9 }), row({ scenario: 'navigation', value: 3 })],
      budgets({ [key]: 6 })
    )
    expect(next.ceilings[key]).toBe(6)
    expect(next.ceilings[other]).toBe(3)
    expect(ratchetBudgets([row({ value: 2 })], budgets({ [key]: 6 })).ceilings[key]).toBe(2)
  })

  test('drops a ceiling whose pair is no longer budgeted', () => {
    const stale = 'portal-islands/own-write/sqlite/api-requests'
    expect(ratchetBudgets([], budgets({ [stale]: 2 })).ceilings[stale]).toBeUndefined()
  })
})

describe("a page load's warm and cold document statements", () => {
  const warm = row({ metric: 'sql-statements-document-warm', value: 19 })
  const cold = row({ metric: 'sql-statements-document-cold', value: 27 })
  const warmKey = budgetKey(warm)
  const coldKey = budgetKey(cold)

  test('a cold count over the warm ceiling is not a breach, and needs no ceiling', () => {
    const verdict = judgeBudgets([warm, cold], budgets({ [warmKey]: 20 }))
    expect(budgetsPass(verdict)).toBe(true)
    expect(verdict.held).toBe(1)
    expect(verdict.unbudgeted).toEqual([])
  })

  test('a warm count over its ceiling is a breach whatever the cold count', () => {
    const verdict = judgeBudgets(
      [
        { ...warm, value: 21 },
        { ...cold, value: 21 },
      ],
      budgets({ [warmKey]: 20 })
    )
    expect(verdict.over.map((finding) => finding.key)).toEqual([warmKey])
  })

  test('a warm load that recorded no statements is a broken instrument; a cold one is not', () => {
    const verdict = judgeBudgets(
      [
        { ...warm, value: null },
        { ...cold, value: null },
      ],
      budgets({ [warmKey]: 20 })
    )
    expect(verdict.unmeasured.map((finding) => finding.key)).toEqual([warmKey])
  })

  test('the ratchet never admits the cold count, and drops the one-load ceiling', () => {
    const oneLoad = budgetKey(row({ metric: 'sql-statements-document' }))
    const next = ratchetBudgets([warm, cold], budgets({ [warmKey]: 20, [oneLoad]: 23 }))
    expect(next.ceilings).toEqual({ [warmKey]: 19 })
    expect(next.ceilings[coldKey]).toBeUndefined()
  })
})

describe('mustReturn: a ceiling raised by hand', () => {
  const key = budgetKey(row({}))
  const entry = { target: 0, since: '2026-11-26', reason: 'the instrument', removedBy: 'the fix' }
  const raised = { note: BUDGETS_NOTE, ceilings: { [key]: 1 }, mustReturn: { [key]: entry } }

  test('is open while its ceiling is above its target, and printed, never failed', () => {
    const verdict = judgeBudgets([row({ value: 1 })], raised)
    expect(verdict.pendingReturns.map((open) => open.key)).toEqual([key])
    expect(budgetsPass(verdict)).toBe(true)
  })

  test('survives a ratchet that cannot lower it', () => {
    expect(ratchetBudgets([row({ value: 1 })], raised).mustReturn).toEqual({ [key]: entry })
  })

  test('closes once the ratchet brings the ceiling back to its target', () => {
    const next = ratchetBudgets([row({ value: 0 })], raised)
    expect(next.ceilings[key]).toBe(0)
    expect(next.mustReturn).toBeUndefined()
    expect(pendingReturnsOf(next)).toEqual([])
  })
})

const load = (overrides: Partial<BudgetRow>): BudgetRow =>
  row({ shape: 'load-wide-table', ...overrides })

describe('report-only load shapes', () => {
  test('a load-* shape is report-only; the default shapes are not', () => {
    expect(isReportOnlyShape('load-boot')).toBe(true)
    expect(isReportOnlyShape('portal-islands')).toBe(false)
    expect(isBudgeted(load({}))).toBe(false)
  })

  test('their rows are never over, unbudgeted or unmeasured, and the run passes', () => {
    const verdict = judgeBudgets(
      [load({ value: 999 }), load({ metric: 'records-reads', value: null })],
      budgets({})
    )
    expect(verdict.held).toBe(0)
    expect(verdict.reportOnly).toBe(2)
    expect(verdict.over).toEqual([])
    expect(verdict.unbudgeted).toEqual([])
    expect(verdict.unmeasured).toEqual([])
    expect(budgetsPass(verdict)).toBe(true)
    expect(describeVerdict(verdict).join('\n')).toContain('report-only')
  })

  test('a ceiling written for one by hand is ignored by the verdict', () => {
    const key = budgetKey(load({}))
    expect(judgeBudgets([load({ value: 999 })], budgets({ [key]: 1 })).over).toEqual([])
  })

  test('the ratchet never writes a ceiling for them, and drops one written by hand', () => {
    const handWritten = budgetKey(load({ metric: 'records-reads' }))
    const next = ratchetBudgets([load({ value: 3 })], budgets({ [handWritten]: 5 }))
    expect(next.ceilings).toEqual({})
  })

  test('the committed baseline holds no ceiling for a load shape', () => {
    const shapes = Object.keys(readPerfBudgets().ceilings).map((key) => key.split('/')[0] ?? '')
    expect(shapes.filter(isReportOnlyShape)).toEqual([])
  })
})

describe('the committed baseline', () => {
  test('decodes, and every ceiling is a non-negative number', () => {
    const committed = readPerfBudgets()
    for (const value of Object.values(committed.ceilings)) {
      expect(value).toBeGreaterThanOrEqual(0)
    }
  })

  test('the acceptance is held on both engines, warm statements and bytes', () => {
    // DEC-1670 point 37: a ceiling here may come down, never go above these.
    //
    // DEC-1670 point 40: every signed-in page that reads a table now carries the
    // inline page-connection script (+1,674 B), an accepted cost included in the
    // two CRM byte ceilings. Once APP-PAGES-ROW-EVENTS-020 takes the script out of
    // the document, bring both back to 101_376 and 48_128 here and in the
    // baseline, whose `mustReturn` entries hold the same targets.
    //
    // Every page's inline click script checks the address a click follows, and
    // must stay inline. The pipeline's and the portal's targets are 49_152 and
    // 266_240 in the baseline.
    //
    // The carried-toast reader is an inline script on every page too, with the title line, the icon
    // element and the message slot of a toast. The portal's ceiling is its measurement rounded up
    // to the next KiB.
    const acceptance: readonly (readonly [string, number, number])[] = [
      ['portal-islands/load', 20, 269_312],
      ['crm-readmodel/dashboard-load', 19, 103_424],
      ['crm-readmodel/pipeline-load', 10, 51_200],
    ]
    const committed = readPerfBudgets()
    for (const [page, statements, bytes] of acceptance) {
      for (const dialect of ['sqlite', 'postgres']) {
        const warm = committed.ceilings[`${page}/${dialect}/sql-statements-document-warm`]
        const html = committed.ceilings[`${page}/${dialect}/html-bytes`]
        expect(warm).toBeDefined()
        expect(warm).toBeLessThanOrEqual(statements)
        expect(html).toBeDefined()
        expect(html).toBeLessThanOrEqual(bytes)
      }
    }
  })

  test("a run's bookkeeping is held at or under the bar the decisions set", () => {
    // DEC-1777 C, amended by DEC-1780 point 8 (f) and kept by DEC-1787 point 4,
    // per 100 runs: 4 statements a run admitted at once, 1 more when it queued, 2
    // more at `concurrency.limit: 1` on PostgreSQL, where a queued run's claim IS
    // the statement that moves it from queued to running, so its bar is 6, not 7
    // (8 (f) as corrected). A ceiling here may come down, never go above these.
    const bar: readonly (readonly [string, string, number, number])[] = [
      ['default-limit', 'sqlite', 400, 500],
      ['default-limit', 'postgres', 400, 500],
      ['limit-one', 'sqlite', 400, 500],
      ['limit-one', 'postgres', 600, 600],
    ]
    const committed = readPerfBudgets()
    for (const [scenario, dialect, admitted, queued] of bar) {
      const at = `automation-run-bar/${scenario}/${dialect}/sql-statements-per-100-runs`
      expect(committed.ceilings[`${at}-admitted`]).toBeLessThanOrEqual(admitted)
      expect(committed.ceilings[`${at}-queued`]).toBeLessThanOrEqual(queued)
    }
  })

  test('no ceiling is left on a pair that is no longer budgeted', () => {
    const committed = readPerfBudgets()
    expect(Object.keys(ratchetBudgets([], committed).ceilings).toSorted()).toEqual(
      Object.keys(committed.ceilings).toSorted()
    )
  })

  test('every mustReturn entry names a ceiling, above its target, with a reason', () => {
    const committed = readPerfBudgets()
    for (const [key, entry] of Object.entries(committed.mustReturn ?? {})) {
      expect(committed.ceilings[key]).toBeGreaterThan(entry.target)
      expect(entry.reason.length).toBeGreaterThan(0)
      expect(entry.removedBy.length).toBeGreaterThan(0)
    }
  })
})
