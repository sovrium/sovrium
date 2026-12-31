/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  E2E_FULL_SUITE_FLOOR,
  E2E_SELECTION_FLOOR,
  evaluateRun,
  executedCount,
  gateReportFile,
  parseCliArgs,
  parseReport,
  type ParseOutcome,
  type RunStats,
} from './check-e2e-ran'

/**
 * A report body shaped exactly like Playwright 1.60.0's JSON reporter output.
 *
 * Captured from a real run rather than invented — the `stats` key set
 * (`startTime`/`duration`/`expected`/`skipped`/`unexpected`/`flaky`) is the
 * whole contract this gate depends on, so a fabricated shape would let the
 * gate pass its own tests while being unable to read a real report.
 */
const report = (stats: Record<string, unknown>, errors: readonly unknown[] = []): string =>
  JSON.stringify({
    config: { version: '1.60.0' },
    suites: [],
    errors,
    stats: { startTime: '2026-08-25T09:09:12.857Z', duration: 31_843.25, ...stats },
  })

const okOutcome = (stats: Partial<RunStats>): ParseOutcome => ({
  ok: true,
  errors: [],
  stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0, durationMs: 0, ...stats },
})

const verdictFor = (outcome: ParseOutcome, floor: number) =>
  evaluateRun({ outcome, floor, label: 'test suite', reportPath: '/tmp/report.json' })

/** Write a report body to a throwaway temp path and return it. */
const tempReport = (body: string): string => {
  const path = join(tmpdir(), `sovrium-e2e-ran-test-${randomUUID()}.json`)
  writeFileSync(path, body, 'utf8')
  return path
}

describe('parseReport', () => {
  test('reads the counts out of a real-shaped Playwright report', () => {
    const outcome = parseReport(report({ expected: 12, unexpected: 1, flaky: 2, skipped: 3 }))

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.stats).toEqual({
      expected: 12,
      unexpected: 1,
      flaky: 2,
      skipped: 3,
      durationMs: 31_843.25,
    })
  })

  test('collects reporter-level errors so a zero-run can explain itself', () => {
    const outcome = parseReport(
      report({ expected: 0, unexpected: 0, flaky: 0, skipped: 0 }, [
        { message: 'Error: No tests found', stack: 'Error: No tests found' },
      ])
    )

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.errors).toEqual(['Error: No tests found'])
  })

  // A missing report is the DEFAULT outcome when the runner dies early, so it
  // must be a first-class finding rather than an exception.
  test('a missing file is a reason, not a throw', () => {
    const outcome = parseReport(undefined)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/does not exist/)
  })

  test('an empty file is a reason', () => {
    const outcome = parseReport('   \n ')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/empty/)
  })

  test('malformed JSON is a reason, not a throw', () => {
    const outcome = parseReport('{ "stats": ')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/not valid JSON/)
  })

  test('a JSON array root is rejected', () => {
    const outcome = parseReport('[]')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/not a JSON object/)
  })

  test('a report with no stats block is rejected', () => {
    const outcome = parseReport(JSON.stringify({ suites: [], errors: [] }))

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/no `stats` block/)
  })

  test('a stats block with non-numeric counts names the offending fields', () => {
    const outcome = parseReport(report({ expected: 'lots', unexpected: 0, flaky: 0, skipped: 0 }))

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toMatch(/expected/)
  })
})

describe('executedCount', () => {
  // Load-bearing: counting `skipped` would let a fully-skipped suite pass,
  // which is the same silent green in a different costume.
  test('excludes skipped tests', () => {
    expect(
      executedCount({ expected: 4, unexpected: 1, flaky: 2, skipped: 900, durationMs: 0 })
    ).toBe(7)
  })
})

describe('evaluateRun', () => {
  test('zero tests executed is RED and says so unambiguously', () => {
    const verdict = verdictFor(okOutcome({}), 10)

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/ZERO tests executed/)
    expect(verdict.message).toMatch(/Required: at least 10/)
  })

  test('zero tests with a fully-skipped suite is still RED', () => {
    const verdict = verdictFor(okOutcome({ skipped: 500 }), 10)

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/ZERO tests executed/)
  })

  test('zero tests surfaces the reporter error when there is one', () => {
    const outcome = parseReport(
      report({ expected: 0, unexpected: 0, flaky: 0, skipped: 0 }, [
        { message: 'Error: No tests found' },
      ])
    )
    const verdict = verdictFor(outcome, 10)

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/No tests found/)
  })

  test('zero tests with no reporter error says the runner executed nothing silently', () => {
    const verdict = verdictFor(okOutcome({}), 10)

    expect(verdict.message).toMatch(/no error at all/)
  })

  test('below the floor is RED and names both numbers', () => {
    const verdict = verdictFor(okOutcome({ expected: 9 }), 10)

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/only 9 test\(s\) executed/)
    expect(verdict.message).toMatch(/floor of 10/)
  })

  test('exactly at the floor is GREEN', () => {
    const verdict = verdictFor(okOutcome({ expected: 10 }), 10)

    expect(verdict.ok).toBe(true)
    expect(verdict.message).toMatch(/10 test\(s\) executed/)
  })

  test('above the floor is GREEN', () => {
    const verdict = verdictFor(okOutcome({ expected: 950, skipped: 40 }), E2E_FULL_SUITE_FLOOR)

    expect(verdict.ok).toBe(true)
  })

  // Failures and flakes still COUNT as executed: the gate measures whether the
  // suite ran, not whether it passed. Pass/fail belongs to the E2E step, which
  // already fails the build — folding it in here would give one check two jobs.
  test('failing and flaky tests count toward the floor', () => {
    const verdict = verdictFor(okOutcome({ expected: 5, unexpected: 3, flaky: 2 }), 10)

    expect(verdict.ok).toBe(true)
    expect(verdict.message).toMatch(/unexpected=3/)
  })

  test('a red suite that ran enough tests still passes THIS gate', () => {
    const verdict = verdictFor(okOutcome({ expected: 0, unexpected: 1200 }), E2E_FULL_SUITE_FLOOR)

    expect(verdict.ok).toBe(true)
  })

  test('an unusable report is RED and names the expected path', () => {
    const verdict = verdictFor({ ok: false, reason: 'the report file does not exist' }, 10)

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/no usable test report/)
    expect(verdict.message).toMatch(/\/tmp\/report\.json/)
    expect(verdict.message).toMatch(/PLAYWRIGHT_JSON_OUTPUT_NAME/)
  })

  test('the label appears in both verdicts so two call sites stay distinguishable', () => {
    const green = evaluateRun({
      outcome: okOutcome({ expected: 5 }),
      floor: 1,
      label: 'smart-E2E selection',
      reportPath: '/tmp/a.json',
    })
    const red = evaluateRun({
      outcome: okOutcome({}),
      floor: 1,
      label: 'smart-E2E selection',
      reportPath: '/tmp/a.json',
    })

    expect(green.message).toMatch(/smart-E2E selection/)
    expect(red.message).toMatch(/smart-E2E selection/)
  })
})

describe('the floors are a ratchet', () => {
  // Not a tautology: it pins the ORDER of magnitude. The full sweep collects
  // 1231 tests; a floor that drifted to single digits would make the gate
  // green on a catastrophic collapse while still "having a floor".
  test('the full-suite floor stays in the hundreds', () => {
    expect(E2E_FULL_SUITE_FLOOR).toBeGreaterThanOrEqual(500)
    expect(E2E_FULL_SUITE_FLOOR).toBeLessThan(1231)
  })

  test('the change-derived selection floor is at least one executed test', () => {
    expect(E2E_SELECTION_FLOOR).toBeGreaterThanOrEqual(1)
  })
})

// The shared entry point for BOTH call sites (the CI step and check-quality.ts),
// so its file-handling decisions are exercised here rather than re-decided per
// caller.
describe('gateReportFile', () => {
  test('reads a report off disk and judges it', async () => {
    const path = tempReport(report({ expected: 4, unexpected: 0, flaky: 0, skipped: 0 }))
    try {
      const verdict = await gateReportFile({ reportPath: path, floor: 4, label: 'disk run' })

      expect(verdict.ok).toBe(true)
      expect(verdict.message).toMatch(/4 test\(s\) executed/)
    } finally {
      rmSync(path, { force: true })
    }
  })

  test('an absent file is RED rather than a thrown ENOENT', async () => {
    const verdict = await gateReportFile({
      reportPath: join(tmpdir(), `sovrium-e2e-ran-missing-${randomUUID()}.json`),
      floor: 1,
      label: 'disk run',
    })

    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/does not exist/)
  })

  // A leftover temp report would let a LATER run be judged on an EARLIER run's
  // evidence — the same class of lie this whole gate exists to catch.
  test('consume:true deletes the report so it cannot be re-read next run', async () => {
    const path = tempReport(report({ expected: 2, unexpected: 0, flaky: 0, skipped: 0 }))
    const verdict = await gateReportFile({
      reportPath: path,
      floor: 1,
      label: 'disk run',
      consume: true,
    })

    expect(verdict.ok).toBe(true)
    expect(existsSync(path)).toBe(false)
  })

  test('without consume the report survives, as CI needs for its artifact upload', async () => {
    const path = tempReport(report({ expected: 2, unexpected: 0, flaky: 0, skipped: 0 }))
    try {
      await gateReportFile({ reportPath: path, floor: 1, label: 'ci run' })

      expect(existsSync(path)).toBe(true)
    } finally {
      rmSync(path, { force: true })
    }
  })
})

describe('parseCliArgs', () => {
  test('takes the report path positionally', () => {
    const args = parseCliArgs(['results.json'])

    expect(args).toMatchObject({ reportPath: 'results.json', floor: E2E_FULL_SUITE_FLOOR })
  })

  test('--floor and --label override the defaults', () => {
    const args = parseCliArgs(['results.json', '--floor', '3', '--label', 'subset'])

    expect(args).toMatchObject({ reportPath: 'results.json', floor: 3, label: 'subset' })
  })

  test('a missing report path is an error, never a silent default', () => {
    const previous = process.env['E2E_RAN_REPORT']
    delete process.env['E2E_RAN_REPORT']
    try {
      const args = parseCliArgs([])
      expect(args).toHaveProperty('error')
    } finally {
      if (previous !== undefined) process.env['E2E_RAN_REPORT'] = previous
    }
  })

  test('a non-numeric --floor is an error', () => {
    const args = parseCliArgs(['results.json', '--floor', 'many'])

    expect(args).toHaveProperty('error')
  })
})

describe('--listed: the floor follows the listed count', () => {
  test('a listed count sets the floor to its share; --floor still wins', () => {
    expect(parseCliArgs(['r.json', '--listed', '1270'])).toMatchObject({ floor: 1080 })
    expect(parseCliArgs(['r.json', '--floor', '5', '--listed', '1270'])).toMatchObject({ floor: 5 })
  })

  test('an unreadable listed count falls back to the absolute floor, never to none', () => {
    expect(parseCliArgs(['r.json', '--listed', ''])).toMatchObject({ floor: E2E_FULL_SUITE_FLOOR })
  })
})

describe('--shard: each shard is held against its own share', () => {
  test("a shard's listed count sets its floor; the report path is still read", () => {
    expect(parseCliArgs(['r.json', '--shard', '1/2', '--listed', '635'])).toMatchObject({
      reportPath: 'r.json',
      floor: 540,
    })
  })

  test('without a listed count a shard gets its share of the absolute floor', () => {
    expect(parseCliArgs(['r.json', '--shard', '2/2', '--listed', ''])).toMatchObject({
      floor: Math.ceil(E2E_FULL_SUITE_FLOOR / 2),
    })
    expect(parseCliArgs(['r.json', '--shard', '2/2'])).toMatchObject({
      floor: Math.ceil(E2E_FULL_SUITE_FLOOR / 2),
    })
  })

  test('an unreadable shard is an error, never the whole-suite floor', () => {
    expect(parseCliArgs(['r.json', '--shard', '1-of-2'])).toHaveProperty('error')
    expect(parseCliArgs(['r.json', '--shard'])).toHaveProperty('error')
  })
})
