/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live failure reporter: names each failing E2E test the moment it fails.
 *
 * WHY THIS EXISTS
 * ---------------
 * CI's E2E job runs the `dot` reporter, which prints one glyph per settled
 * attempt and NAMES a failing test only in the end-of-run epilogue. On a sweep
 * of about an hour that means a red is visible as an `F` early in the log and
 * unnameable until the run ends: during the 0.38.0 cut, a final failure sat
 * anonymous for ~50 minutes. This reporter runs beside `dot` and `json` and
 * prints one short block per failure as it happens, so a red can be triaged and
 * fixed while the rest of the sweep keeps running.
 *
 * WHAT IT PRINTS, AND WHAT IT DELIBERATELY DOES NOT
 * -------------------------------------------------
 * For a failed or timed-out attempt (one that did not END as the test expected,
 * so a `test.fail()` that fails stays silent):
 *
 *   E2E FAILED (final, retry 2/2) specs/tables/x.spec.ts:42
 *     [chromium] › tables/x.spec.ts › Tables › APP-X-001: does the thing
 *     Error: expect(locator).toBeVisible() failed
 *     ...the first lines of the first error, ANSI stripped...
 *     Reproduce: bun test:e2e -- specs/tables/x.spec.ts --grep "APP-X-001: does the thing"
 *
 * A non-final attempt says `retry N/M` without `final` and carries no
 * reproduce line, since a retry may still turn it green. A test that passes
 * on a retry gets ONE line (`E2E FLAKY ...`). Nothing else: no stdout, no
 * stderr, no call log, no stack. Those stay where `quiet` (playwright.config.ts)
 * sends them, the JSON report and the HTML report, and the end-of-run
 * epilogue still prints the complete failure blocks.
 *
 * Severity is a word, never a glyph: the terminal standard's glyph set is
 * closed at `✓ ⚠ →` and carries no failure mark
 * (docs/architecture/patterns/terminal-language.md, T8). Output is plain text
 * with no colour, because the consumer is a CI log; ANSI sequences inside an
 * error message (Playwright colours its matcher diffs) are stripped.
 *
 * IT MUST NEVER BREAK THE RUN IT REPORTS ON
 * -----------------------------------------
 * A reporter runs inside the runner process, which is the reason
 * `scripts/harness/report-e2e-failures.ts` chose a post-run step over one. This
 * file is the inline complement to that step, not its replacement, and it is
 * written to fail safe: every hook body is guarded, and a formatting error
 * prints one line naming itself rather than throwing into Playwright.
 *
 * Registered in two places, which must agree: the `reporter` list of
 * `playwright.config.ts` on CI, and the `--reporter=` flag of the E2E step in
 * `.github/workflows/ci.yml` (a CLI `--reporter` REPLACES the config list).
 */

import { relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

/** How many lines of the first error message a block carries. */
export const ERROR_LINE_LIMIT = 6

/** Longest single line a block carries before it is cut. */
export const LINE_CHAR_LIMIT = 200

/** The marker that opens every block, so `grep 'E2E FAILED'` finds them all. */
export const FAILED_MARKER = 'E2E FAILED'

/** The marker of the one-line flaky notice. */
export const FLAKY_MARKER = 'E2E FLAKY'

/** What one settled attempt needs to be rendered, read off the reporter API. */
export interface AttemptView {
  /** Repository-relative spec file. */
  readonly file: string
  readonly line: number
  /** Playwright's title path: project, file, describe blocks, test title. */
  readonly titlePath: readonly string[]
  /** The test's own title, the last element of `titlePath`. */
  readonly title: string
  readonly status: TestResult['status']
  readonly expectedStatus: TestCase['expectedStatus']
  readonly retry: number
  readonly retries: number
  /** The first error's message, raw (may carry ANSI sequences). */
  readonly errorMessage: string | undefined
}

/** What an attempt amounts to for this reporter. */
export type AttemptKind = 'failed' | 'final-failure' | 'flaky' | 'silent'

export const classifyAttempt = (attempt: AttemptView): AttemptKind => {
  const isFailure = attempt.status === 'failed' || attempt.status === 'timedOut'
  if (isFailure && attempt.status !== attempt.expectedStatus) {
    return attempt.retry >= attempt.retries ? 'final-failure' : 'failed'
  }
  if (attempt.status === 'passed' && attempt.retry > 0 && attempt.expectedStatus === 'passed') {
    return 'flaky'
  }
  return 'silent'
}

const clip = (line: string): string =>
  line.length > LINE_CHAR_LIMIT ? `${line.slice(0, LINE_CHAR_LIMIT - 3)}...` : line

/** The first non-blank lines of an error message, ANSI stripped and clipped. */
export const errorExcerpt = (message: string | undefined): readonly string[] => {
  if (message === undefined) return ['(no error message recorded)']
  const lines = stripVTControlCharacters(message)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
  if (lines.length === 0) return ['(empty error message)']
  const head = lines.slice(0, ERROR_LINE_LIMIT).map(clip)
  return lines.length > ERROR_LINE_LIMIT
    ? [...head, `(${lines.length - ERROR_LINE_LIMIT} more line(s) in the end-of-run report)`]
    : head
}

/**
 * The title as a `--grep` argument inside shell double quotes.
 *
 * `--grep` is a regular expression, so metacharacters are escaped first; the
 * result is then escaped for a POSIX double-quoted string, where only
 * `\`, `"`, `$` and a backtick are special.
 */
export const grepArgument = (title: string): string => {
  const regex = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return `"${regex.replace(/[\\"$`]/g, '\\$&')}"`
}

/** The local command that re-runs exactly this test through the scoped wrapper. */
export const reproduceCommand = (file: string, title: string): string =>
  `bun test:e2e -- ${file} --grep ${grepArgument(title)}`

/** `[chromium] › tables/x.spec.ts › Describe › title`, Playwright's own shape. */
export const formatTitlePath = (titlePath: readonly string[]): string => {
  const [project, ...rest] = titlePath.filter((part) => part.length > 0)
  if (project === undefined) return '(untitled)'
  return rest.length === 0 ? project : [`[${project}]`, ...rest].join(' › ')
}

const retryLabel = (attempt: AttemptView): string => `retry ${attempt.retry}/${attempt.retries}`

/** The block for a failed attempt, or `undefined` when the attempt is not one. */
export const formatFailureBlock = (attempt: AttemptView): string | undefined => {
  const kind = classifyAttempt(attempt)
  if (kind !== 'failed' && kind !== 'final-failure') return undefined
  const final = kind === 'final-failure'
  const timedOut = attempt.status === 'timedOut' ? ', timed out' : ''
  const header = `${FAILED_MARKER} (${final ? 'final, ' : ''}${retryLabel(attempt)}${timedOut}) ${attempt.file}:${attempt.line}`
  const body = [
    formatTitlePath(attempt.titlePath),
    ...errorExcerpt(attempt.errorMessage),
    ...(final ? [`Reproduce: ${reproduceCommand(attempt.file, attempt.title)}`] : []),
  ]
  return [header, ...body.map((line) => `  ${line}`)].join('\n')
}

/** The one line for a test that passed on a retry. */
export const formatFlakyLine = (attempt: AttemptView): string | undefined =>
  classifyAttempt(attempt) === 'flaky'
    ? `${FLAKY_MARKER} (passed on ${retryLabel(attempt)}) ${attempt.file}:${attempt.line} ${formatTitlePath(attempt.titlePath)}`
    : undefined

/** Reads the reporter API objects into the plain view the formatters take. */
export const toAttemptView = (test: TestCase, result: TestResult, cwd: string): AttemptView => ({
  file: relative(cwd, test.location.file),
  line: test.location.line,
  titlePath: test.titlePath(),
  title: test.title,
  status: result.status,
  expectedStatus: test.expectedStatus,
  retry: result.retry,
  retries: test.retries,
  errorMessage: result.errors[0]?.message ?? result.error?.message,
})

/**
 * Prints each block on its own lines. `dot` writes glyphs without a newline,
 * so a block opens with one to avoid landing mid-row, and closes with one so
 * the next glyph starts a fresh row.
 */
export default class E2eLiveFailureReporter implements Reporter {
  private readonly cwd = process.cwd()

  printsToStdio(): boolean {
    return true
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    try {
      const view = toAttemptView(test, result, this.cwd)
      const text = formatFailureBlock(view) ?? formatFlakyLine(view)
      if (text !== undefined) process.stdout.write(`\n${text}\n`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      process.stdout.write(`\ne2e-live-failure-reporter could not format a result: ${reason}\n`)
    }
  }
}
