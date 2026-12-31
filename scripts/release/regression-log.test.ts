/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SUITE_BUDGET_SOURCE, formatRegressionVerdict, parseRegressionLog } from './regression-log'

/**
 * The tail of the 0.39.0 full-regression log, trimmed: a teardown guard fired
 * AFTER the last test, and the summary carries it as `1 error was not a part
 * of any test` under the four named failures. Paths anonymised.
 */
const LOG_0_39_0 = `  ✓  1403 [chromium] › specs/user-management/admin-user-management/set-user-role.spec.ts:1467:2 › Admin: Set user role › admin can complete full set-role workflow @regression (26.1s)
Cleaning up environment...
Error: The shared pre-compiled stylesheet was MODIFIED during this run.
  Path:     /tmp/sovrium-test-css-44207.css
  Expected: 554347aa291d4e2a9c7dd732f6fba3c81e5229066b446e954b1acb22e65fc23f
  Actual:   b743a29cfd9032ac71ad079b355344acc64a4a88fc888c5851cbc39628c51257

   at global-setup.ts:286

  1) [chromium] › specs/authentication/invitation-lifecycle.spec.ts:725:2 › invitation lifecycle @regression

    Error: expect(locator).toBeVisible() failed

  4 failed
    [chromium] › specs/authentication/invitation-lifecycle.spec.ts:725:2 › invitation lifecycle @regression
    [chromium] › specs/cli/starting-server/watch-dev-experience.spec.ts:1924:2 › watch dev experience @regression
    [chromium] › specs/pages/data-components/data-binding/table-route-param.spec.ts:288:2 › table route param @regression
    [chromium] › specs/tables/table-definition/table-structure-and-identity.spec.ts:854:2 › table structure @regression
  13 skipped
  1388 passed (43.6m)
  1 error was not a part of any test, see above for details
error: script "test:e2e:regression" exited with code 1
`

const GREEN = `  ✓  1 [chromium] › specs/a.spec.ts:1:1 › a @regression (1.0s)
  2 flaky
    [chromium] › specs/b.spec.ts:3:1 › b @regression
    [chromium] › specs/c.spec.ts:4:1 › c @regression
  12 skipped
  1400 passed (41.0m)
`

const kinds = (log: string, floor?: number): readonly string[] =>
  parseRegressionLog(log, floor).failures.map((failure) => failure.kind)

describe('parseRegressionLog on the 0.39.0 log', () => {
  const verdict = parseRegressionLog(LOG_0_39_0)

  test('fails on the error outside any test AND the teardown guard, not only the named tests', () => {
    expect(verdict.ok).toBe(false)
    expect(kinds(LOG_0_39_0)).toEqual(['errors-outside-tests', 'setup-guard', 'failed-tests'])
  })

  test('lists the four named failures separately from the harness failure', () => {
    expect(verdict.failedTests).toHaveLength(4)
    expect(verdict.failedTests[0]).toStartWith('[chromium] › specs/authentication/')
    const printed = formatRegressionVerdict(verdict)
    const harnessAt = printed.indexOf('harness failures (not test failures — triage these first):')
    const testsAt = printed.indexOf('failed tests:')
    expect(harnessAt).toBeGreaterThan(-1)
    expect(testsAt).toBeGreaterThan(harnessAt)
    expect(printed.join('\n')).toContain('shared pre-compiled stylesheet modified')
  })

  test('reads every count', () => {
    expect(verdict.counts).toEqual({
      passed: 1388,
      failed: 4,
      flaky: 0,
      skipped: 13,
      didNotRun: 0,
      interrupted: 0,
      errorsOutsideTests: 1,
    })
  })
})

describe('parseRegressionLog failure classes', () => {
  test('a green run with flaky tests passes and reports them', () => {
    const verdict = parseRegressionLog(GREEN)
    expect(verdict.ok).toBe(true)
    expect(verdict.flakyTests).toHaveLength(2)
    expect(verdict.counts.flaky).toBe(2)
  })

  test('the guard fails on its own, even with a clean summary', () => {
    const log = `Error: The shared pre-compiled stylesheet was MODIFIED during this run.\n${GREEN}`
    expect(kinds(log)).toEqual(['setup-guard'])
  })

  test('the plural spelling of errors outside tests', () => {
    expect(
      kinds(`${GREEN}  3 errors were not a part of any test, see above for details\n`)
    ).toEqual(['errors-outside-tests'])
  })

  test('did not run and interrupted', () => {
    expect(kinds(`${GREEN}  7 did not run\n  2 interrupted\n`)).toEqual([
      'did-not-run',
      'interrupted',
    ])
  })

  test('every setup guard is recognised', () => {
    const guards = [
      'Error: PostgreSQL container failed after 3 attempts. Last error: timeout',
      'Error: Docker context is "colima" but no Colima socket could be found.',
      'Error: SOVRIUM_E2E_BINARY=/repo/sovrium is STALE (src changed); the run would validate old code.',
      'Error: SOVRIUM_E2E_BINARY=/repo/x is not an executable file.',
    ]
    guards.forEach((line) => expect(kinds(`${line}\n${GREEN}`)).toEqual(['setup-guard']))
  })

  test('a log with no summary did not complete', () => {
    expect(kinds('Running 1400 tests using 6 workers\n  ✓  1 a (1s)\n')).toEqual(['no-summary'])
  })

  test('a run under the floor fails as catastrophic silence', () => {
    expect(kinds('  12 passed (3s)\n', 900)).toEqual(['floor'])
    expect(kinds('  12 passed (3s)\n', 10)).toEqual([])
  })

  test('ANSI colour and CRLF line endings do not hide a line', () => {
    const coloured = `\u001B[31m  1 failed\u001B[39m\r\n    [chromium] › specs/x.spec.ts:1:1 › x\r\n\u001B[32m  1400 passed (40m)\u001B[39m\r\n`
    const verdict = parseRegressionLog(coloured)
    expect(verdict.counts.failed).toBe(1)
    expect(verdict.failedTests).toEqual(['[chromium] › specs/x.spec.ts:1:1 › x'])
  })

  test('a run cut by globalTimeout names the budget first, ahead of its consequences', () => {
    // The tail of a full run, trimmed.
    const log = `\u001B[31mTimed out waiting 3600s for the test suite to run\u001B[39m
\u001B[31mTimed out waiting 3600s for the teardown for test suite to run\u001B[39m
  30 failed
    [chromium] › specs/x.spec.ts:1:1 › x @regression
  23 skipped
  47 did not run
  1758 passed (1.0h)
  2 errors were not a part of any test, see above for details
`
    const verdict = parseRegressionLog(log)
    expect(kinds(log)).toEqual([
      'global-timeout',
      'errors-outside-tests',
      'did-not-run',
      'failed-tests',
    ])
    expect(verdict.failures[0]?.message).toContain('3600s = 60 min')
    expect(verdict.failures[0]?.message).toContain(SUITE_BUDGET_SOURCE)
  })

  test('the teardown-only timeout line alone is not read as the suite timeout', () => {
    expect(
      kinds(`Timed out waiting 3600s for the teardown for test suite to run\n${GREEN}`)
    ).toEqual([])
  })

  test('a host freeze is a warning, not a failure', () => {
    const verdict = parseRegressionLog(
      `Warning: This run was frozen: 1 host suspend(s), 4m total.\n${GREEN}`
    )
    expect(verdict.ok).toBe(true)
    expect(verdict.warnings).toHaveLength(1)
  })
})
