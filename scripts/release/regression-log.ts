#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read a full `@regression` run's terminal log and say whether it may gate a
 * release cut — including the failures that are NOT named tests.
 *
 * WHY THIS EXISTS
 * ---------------
 * A run can fail outside every test. A teardown guard prints
 * `Error: The shared pre-compiled stylesheet was MODIFIED during this run.` right
 * after `Cleaning up environment...`, and the summary adds `1 error was not a part
 * of any test`, under the `N failed` list. A human reading a log of tens of
 * thousands of lines reads the list; this parser reads every line the list leaves
 * out.
 *
 * FAILURE CLASSES — each one fails the verdict on its own
 * --------------------------------------------------------
 *   global-timeout        `Timed out waiting Ns for the test suite to run` —
 *                         Playwright's `globalTimeout` fired; every `did not
 *                         run` and a cut teardown follow from it, so it is
 *                         listed FIRST and names where the budget lives
 *   errors-outside-tests  `N error(s) was/were not a part of any test` —
 *                         globalSetup/globalTeardown threw, or a worker died
 *   did-not-run           `N did not run` — a dependency or a bail cut tests
 *   interrupted           `N interrupted` — the run was stopped part-way
 *   setup-guard           a guard {@link SETUP_GUARDS} names, wherever it prints
 *   no-summary            no `N passed` line at all — the run never finished
 *   floor                 passed + failed + flaky under the full-suite floor
 *                         (`E2E_FULL_SUITE_FLOOR`, the one `check-e2e-ran.ts`
 *                         enforces on CI) — the catastrophic-silence detector
 *   failed-tests          `N failed` — the named tests, listed SEPARATELY so the
 *                         triage of a test failure and of a harness failure
 *                         never share one list again
 *
 * `N flaky` is reported and never fails: a flaky test passed on retry, and the
 * release has always treated that as a pass.
 *
 * Usage (re-triage a log that already exists):
 *   bun run scripts/release/regression-log.ts <path/to/full-regression.log>
 * Exit 0 = the log gates a cut. Exit 1 = anything else.
 */

import { readFileSync } from 'node:fs'
import { E2E_FULL_SUITE_FLOOR } from '../lib/e2e-floor'

export type RegressionFailureClass =
  | 'global-timeout'
  | 'errors-outside-tests'
  | 'did-not-run'
  | 'interrupted'
  | 'setup-guard'
  | 'no-summary'
  | 'floor'
  | 'failed-tests'

export interface RegressionFailure {
  readonly kind: RegressionFailureClass
  readonly message: string
}

export interface RegressionCounts {
  readonly passed: number
  readonly failed: number
  readonly flaky: number
  readonly skipped: number
  readonly didNotRun: number
  readonly interrupted: number
  readonly errorsOutsideTests: number
}

export interface RegressionVerdict {
  readonly ok: boolean
  readonly counts: RegressionCounts
  readonly failures: readonly RegressionFailure[]
  /** The `N failed` list, one Playwright title line per test. */
  readonly failedTests: readonly string[]
  /** The `N flaky` list — reported, never failing. */
  readonly flakyTests: readonly string[]
  /** Lines worth a look that do not fail the cut (a host freeze, a cleanup error). */
  readonly warnings: readonly string[]
}

/**
 * The guard messages `specs/global-setup.ts`, `specs/global-teardown.ts` and
 * `specs/fixtures/spawn-sovrium.ts` throw. Each one aborts the harness rather
 * than a test, which is exactly why a reader of the failed-test list misses it.
 * Matched on a stable phrase of the message, never its variable parts.
 */
export const SETUP_GUARDS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  {
    name: 'shared pre-compiled stylesheet modified',
    pattern: /The shared pre-compiled stylesheet was MODIFIED during this run/,
  },
  { name: 'setup step exhausted its retries', pattern: /failed after \d+ attempts\. Last error:/ },
  { name: 'no Colima socket', pattern: /Docker context is "colima" but no Colima socket/ },
  {
    name: 'E2E binary refused',
    pattern: /SOVRIUM_E2E_BINARY=\S+ (?:is not an executable file|cannot be checked|is STALE)/,
  },
]

/** Playwright's own line when `globalTimeout` fires; the number is the budget in seconds. */
const GLOBAL_TIMEOUT = /^Timed out waiting (\d+)s for the test suite to run$/m

/** Where the budget is chosen, so the failure line says what to read next. */
export const SUITE_BUDGET_SOURCE = 'specs/fixtures/suite-budget.ts'

const WARNINGS: readonly RegExp[] = [/This run was frozen: /, /Cleanup error: /]

// eslint-disable-next-line no-control-regex -- strip ANSI colour codes from a terminal log
const ANSI = /\u001B\[[0-9;]*m/g

const count = (log: string, pattern: RegExp): number => {
  const match = pattern.exec(log)
  return match === null ? 0 : Number(match[1])
}

/** The indented title lines under a `  N <label>` summary header. */
const listUnder = (lines: readonly string[], label: string): readonly string[] => {
  const header = new RegExp(`^ {2}\\d+ ${label}$`)
  const at = lines.findLastIndex((line) => header.test(line))
  if (at === -1) return []
  const rest = lines.slice(at + 1)
  const end = rest.findIndex((line) => !/^ {4}\S/.test(line))
  return (end === -1 ? rest : rest.slice(0, end)).map((line) => line.trim())
}

/** Parse a Playwright `list`/`line` reporter log into a release verdict. */
export const parseRegressionLog = (
  raw: string,
  floor: number = E2E_FULL_SUITE_FLOOR
): RegressionVerdict => {
  const log = raw.replaceAll(ANSI, '').replaceAll('\r\n', '\n')
  const lines = log.split('\n')
  const counts: RegressionCounts = {
    passed: count(log, /^ {2}(\d+) passed\b/m),
    failed: count(log, /^ {2}(\d+) failed$/m),
    flaky: count(log, /^ {2}(\d+) flaky$/m),
    skipped: count(log, /^ {2}(\d+) skipped$/m),
    didNotRun: count(log, /^ {2}(\d+) did not run$/m),
    interrupted: count(log, /^ {2}(\d+) interrupted$/m),
    errorsOutsideTests: count(log, /^ {2}(\d+) errors? (?:was|were) not a part of any test/m),
  }
  const hasSummary = /^ {2}\d+ passed\b/m.test(log)
  const executed = counts.passed + counts.failed + counts.flaky
  const guards = SETUP_GUARDS.filter((guard) => guard.pattern.test(log))
  const timedOutAfter = count(log, GLOBAL_TIMEOUT)

  const failures: readonly RegressionFailure[] = [
    ...(timedOutAfter > 0
      ? [
          {
            kind: 'global-timeout' as const,
            message: `the run hit Playwright's globalTimeout (${timedOutAfter}s = ${Math.round(timedOutAfter / 60)} min) before it finished — the budget is chosen in ${SUITE_BUDGET_SOURCE}; a run cut there reports less than it knows (unrun tests, a teardown that never ran)`,
          },
        ]
      : []),
    ...(counts.errorsOutsideTests > 0
      ? [
          {
            kind: 'errors-outside-tests' as const,
            message: `${counts.errorsOutsideTests} error(s) not part of any test — a global setup/teardown or a worker failed; read the Error block above the summary`,
          },
        ]
      : []),
    ...(counts.didNotRun > 0
      ? [{ kind: 'did-not-run' as const, message: `${counts.didNotRun} test(s) did not run` }]
      : []),
    ...(counts.interrupted > 0
      ? [{ kind: 'interrupted' as const, message: `${counts.interrupted} test(s) interrupted` }]
      : []),
    ...guards.map((guard) => ({
      kind: 'setup-guard' as const,
      message: `harness guard fired: ${guard.name}`,
    })),
    ...(hasSummary
      ? []
      : [
          {
            kind: 'no-summary' as const,
            message: 'no `N passed` summary line — the run did not complete',
          },
        ]),
    ...(hasSummary && executed < floor
      ? [
          {
            kind: 'floor' as const,
            message: `${executed} test(s) executed, under the full-suite floor of ${floor}`,
          },
        ]
      : []),
    ...(counts.failed > 0
      ? [{ kind: 'failed-tests' as const, message: `${counts.failed} named test(s) failed` }]
      : []),
  ]

  return {
    ok: failures.length === 0,
    counts,
    failures,
    failedTests: listUnder(lines, 'failed'),
    flakyTests: listUnder(lines, 'flaky'),
    warnings: lines.filter((line) => WARNINGS.some((pattern) => pattern.test(line))),
  }
}

/** The verdict as printable lines: harness failures first, named tests apart. */
export const formatRegressionVerdict = (verdict: RegressionVerdict): readonly string[] => {
  const { counts } = verdict
  const harness = verdict.failures.filter((failure) => failure.kind !== 'failed-tests')
  return [
    `regression: ${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} flaky, ` +
      `${counts.skipped} skipped, ${counts.didNotRun} did not run, ` +
      `${counts.errorsOutsideTests} error(s) outside tests`,
    ...(harness.length > 0 ? ['harness failures (not test failures — triage these first):'] : []),
    ...harness.map((failure) => `  [${failure.kind}] ${failure.message}`),
    ...(verdict.failedTests.length > 0 ? ['failed tests:'] : []),
    ...verdict.failedTests.map((title) => `  ${title}`),
    ...(verdict.flakyTests.length > 0 ? ['flaky tests (not failing):'] : []),
    ...verdict.flakyTests.map((title) => `  ${title}`),
    ...verdict.warnings.map((line) => `warning: ${line.trim()}`),
  ]
}

if (import.meta.main) {
  const path = process.argv[2]
  if (path === undefined) {
    process.stderr.write('Usage: bun run scripts/release/regression-log.ts <log file>\n')
    process.exit(2)
  }
  const verdict = parseRegressionLog(readFileSync(path, 'utf8'))
  formatRegressionVerdict(verdict).forEach((line) => console.log(line))
  process.exit(verdict.ok ? 0 : 1)
}
