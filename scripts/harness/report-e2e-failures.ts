#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E failure reporter — the readable half of the quiet CI log.
 *
 * WHY THIS EXISTS
 * ---------------
 * `playwright.config.ts` sets `quiet` on CI, which stops the dot reporter
 * echoing every worker's stdout into the job log. That echo was the flood
 * (~36 lines of per-boot server chatter per test, against ~1500 tests), and it
 * was also the only place a failing test's SERVER-side output appeared — as an
 * unattributed, interleaved run of lines somewhere above the failure list,
 * which in practice nobody could pair with the test that produced it.
 *
 * Playwright's own failure epilogue is complete on the TEST side (error, call
 * log, source excerpt, stack, attachment paths) and says nothing about what the
 * server printed. This script closes that gap from the JSON report the workflow
 * ALREADY writes and uploads, and prints it per failing test inside a
 * `::group::` fold, so a run with twenty failures is twenty foldable blocks
 * rather than thirty thousand lines.
 *
 * IT GATES NOTHING, AND THAT IS DELIBERATE
 * ----------------------------------------
 * Pass/fail belongs to the E2E step, which re-raises Playwright's exit code,
 * and "did the suite run at all" belongs to `scripts/quality/check-e2e-ran.ts`.
 * A third opinion on the same question would only make a red run ambiguous. So
 * this script ALWAYS exits 0 — including when the report is missing or
 * unparseable, which is the ordinary case when an earlier step failed before
 * Playwright ever started. A reporter that can fail a build is a gate wearing a
 * disguise, and this one must never be the reason a diagnosis is unavailable.
 *
 * WHY A WORKFLOW STEP AND NOT A CUSTOM PLAYWRIGHT REPORTER
 * -------------------------------------------------------
 * A custom reporter would print inline and need no JSON, but it runs inside the
 * test process: a bug in it breaks the very run it is meant to explain. Reading
 * the report afterwards cannot. The JSON is guaranteed to be on disk by then —
 * the E2E step `mv`s it into place BEFORE re-raising the runner's exit code,
 * precisely so a red run keeps its evidence.
 *
 * The inline half now exists too, as a COMPLEMENT rather than a replacement:
 * `scripts/test/e2e-live-failure-reporter.ts` names each failure the moment it
 * settles, carries no server output, and guards every hook so it cannot throw
 * into the runner. This step stays the place a failure's server output is read.
 *
 * USAGE
 * -----
 *   bun run scripts/harness/report-e2e-failures.ts <report.json> [--tail N]
 *
 * `--tail` bounds the captured stdout/stderr printed per failing test (default
 * 120 lines per stream). The bound exists so this step cannot itself become the
 * new flood; the untruncated text is always in the uploaded JSON artifact, and
 * every truncated block says so and says where.
 */

import { readFile } from 'node:fs/promises'

// =============================================================================
// The shape we read out of Playwright's JSON report
// =============================================================================

/**
 * Only the fields this script reads, typed structurally.
 *
 * Deliberately NOT imported from `@playwright/test/reporter`: that type describes
 * the in-process reporter API, while this file reads the SERIALISED document,
 * whose `suites`/`specs` nesting is a different shape. Declaring what we consume
 * keeps the parse honest about the ~6 fields it actually depends on.
 */
interface JsonAttachment {
  readonly name?: string
  readonly contentType?: string
  readonly path?: string
}

interface JsonError {
  readonly message?: string
  readonly stack?: string
}

interface JsonStdio {
  readonly text?: string
  readonly buffer?: string
}

interface JsonResult {
  readonly status?: string
  readonly retry?: number
  readonly duration?: number
  readonly workerIndex?: number
  readonly errors?: readonly JsonError[]
  readonly attachments?: readonly JsonAttachment[]
  readonly stdout?: readonly JsonStdio[]
  readonly stderr?: readonly JsonStdio[]
}

interface JsonTest {
  readonly status?: string
  readonly projectName?: string
  readonly results?: readonly JsonResult[]
}

interface JsonSpec {
  readonly title?: string
  readonly file?: string
  readonly line?: number
  readonly ok?: boolean
  readonly tests?: readonly JsonTest[]
}

interface JsonSuite {
  readonly title?: string
  readonly suites?: readonly JsonSuite[]
  readonly specs?: readonly JsonSpec[]
}

interface JsonReport {
  readonly suites?: readonly JsonSuite[]
  readonly stats?: { readonly unexpected?: number; readonly flaky?: number }
}

/** One failing (or flaky) test, flattened out of the suite tree. */
export interface FailedTest {
  readonly title: string
  readonly location: string
  readonly outcome: 'failed' | 'flaky'
  readonly attempts: readonly JsonResult[]
}

// =============================================================================
// Flattening
// =============================================================================

/**
 * Walk the `suites -> suites -> specs` tree and return every spec.
 *
 * Recursive because the nesting depth is a property of the spec file (project ->
 * file -> `describe` -> nested `describe`), not a constant; a two-level reader
 * silently skips every test inside a nested `describe`, which is most of this
 * suite.
 */
const collectSpecs = (suites: readonly JsonSuite[] | undefined): readonly JsonSpec[] =>
  (suites ?? []).flatMap((suite) => [...(suite.specs ?? []), ...collectSpecs(suite.suites ?? [])])

/** Full title of a spec, as the failure list prints it. */
const specTitle = (spec: JsonSpec, test: JsonTest): string =>
  [test.projectName ? `[${test.projectName}]` : undefined, spec.title ?? '(untitled)']
    .filter((part): part is string => part !== undefined)
    .join(' › ')

/**
 * Classify a test by its per-test `status` field, which is Playwright's OUTCOME
 * (`expected` / `unexpected` / `flaky` / `skipped`) rather than the status of
 * any single attempt.
 *
 * Reading the last attempt instead would report every flaky test as a pass and
 * so print nothing for exactly the runs that are hardest to diagnose — a flake
 * is the case where the captured server output matters most, because the test
 * body is by definition not deterministic about it.
 */
const outcomeOf = (test: JsonTest): 'failed' | 'flaky' | undefined => {
  if (test.status === 'unexpected') return 'failed'
  if (test.status === 'flaky') return 'flaky'
  return undefined
}

export const collectFailures = (report: JsonReport): readonly FailedTest[] =>
  collectSpecs(report.suites).flatMap((spec) =>
    (spec.tests ?? []).flatMap((test) => {
      const outcome = outcomeOf(test)
      if (outcome === undefined) return []
      return [
        {
          title: specTitle(spec, test),
          location: `${spec.file ?? '?'}:${spec.line ?? 0}`,
          outcome,
          attempts: test.results ?? [],
        },
      ]
    })
  )

// =============================================================================
// Rendering
// =============================================================================

/** Default per-stream line budget for the captured output of one failing test. */
export const DEFAULT_TAIL_LINES = 120

/** Decode one stdio entry — Playwright emits either `text` or a base64 `buffer`. */
const stdioText = (entry: JsonStdio): string => {
  if (typeof entry.text === 'string') return entry.text
  if (typeof entry.buffer === 'string') {
    try {
      return Buffer.from(entry.buffer, 'base64').toString('utf8')
    } catch {
      return ''
    }
  }
  return ''
}

/**
 * Join the chunks of one stream and keep the LAST `tail` lines.
 *
 * The tail rather than the head: a server's boot banner repeats identically on
 * every test, while the lines immediately before the assertion gave up are the
 * ones that differ.
 */
export const tailOf = (
  entries: readonly JsonStdio[] | undefined,
  tail: number
): { readonly lines: readonly string[]; readonly dropped: number } => {
  const lines = (entries ?? [])
    .map(stdioText)
    .join('')
    .split('\n')
    .filter((line) => line.trim().length > 0)
  if (lines.length <= tail) return { lines, dropped: 0 }
  return { lines: lines.slice(lines.length - tail), dropped: lines.length - tail }
}

const renderStream = (
  label: string,
  entries: readonly JsonStdio[] | undefined,
  tail: number,
  reportPath: string
): readonly string[] => {
  const { lines, dropped } = tailOf(entries, tail)
  if (lines.length === 0) return []
  const header =
    dropped === 0
      ? `  -- captured ${label} (${lines.length} line(s)) --`
      : `  -- captured ${label} (last ${lines.length} of ${lines.length + dropped} line(s); the full text is in ${reportPath}) --`
  return [header, ...lines.map((line) => `  ${line}`)]
}

const renderAttempt = (
  attempt: JsonResult,
  index: number,
  total: number,
  tail: number,
  reportPath: string
): readonly string[] => [
  `  attempt ${index + 1}/${total}: ${attempt.status ?? 'unknown'}` +
    (typeof attempt.duration === 'number' ? ` in ${Math.round(attempt.duration)}ms` : '') +
    (typeof attempt.workerIndex === 'number' ? ` on worker ${attempt.workerIndex}` : ''),
  ...(attempt.errors ?? []).flatMap((error) =>
    (error.stack ?? error.message ?? '')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => `    ${line}`)
  ),
  ...(attempt.attachments ?? []).map(
    (attachment) =>
      `    attachment: ${attachment.name ?? '(unnamed)'} -> ${attachment.path ?? '(inline body, see the JSON report)'}`
  ),
  ...renderStream('stdout', attempt.stdout, tail, reportPath),
  ...renderStream('stderr', attempt.stderr, tail, reportPath),
]

/**
 * Render the whole report.
 *
 * The flat INDEX comes first and is never folded: a reader scanning a collapsed
 * job log has to be able to see WHICH tests failed without expanding twenty
 * groups. The per-test detail then follows, each inside its own
 * `::group::`/`::endgroup::` pair, which GitHub's log viewer folds.
 */
export const renderReport = (
  failures: readonly FailedTest[],
  reportPath: string,
  tail: number
): readonly string[] => {
  if (failures.length === 0) {
    return [
      `No failed or flaky tests in ${reportPath} — nothing to expand.`,
      'If the job is red, the cause is outside the Playwright run (setup, the binary build, or the "tests actually ran" floor).',
    ]
  }

  const failed = failures.filter((failure) => failure.outcome === 'failed')
  const flaky = failures.filter((failure) => failure.outcome === 'flaky')

  return [
    `E2E outcome detail from ${reportPath}: ${failed.length} failed, ${flaky.length} flaky.`,
    'Playwright already printed each error and its call log above; the groups below add the',
    'SERVER output captured during that test, which the CI log no longer echoes inline.',
    '',
    ...failures.map(
      (failure, index) =>
        `  ${index + 1}. ${failure.outcome.toUpperCase()} ${failure.location} — ${failure.title}`
    ),
    '',
    ...failures.flatMap((failure, index) => [
      `::group::${index + 1}/${failures.length} ${failure.outcome.toUpperCase()} ${failure.location} — ${failure.title}`,
      ...failure.attempts.flatMap((attempt, attemptIndex) =>
        renderAttempt(attempt, attemptIndex, failure.attempts.length, tail, reportPath)
      ),
      '::endgroup::',
    ]),
  ]
}

// =============================================================================
// CLI
// =============================================================================

export interface CliArgs {
  readonly reportPath: string
  readonly tail: number
}

export const parseCliArgs = (argv: readonly string[]): CliArgs => {
  const positional = argv.filter((arg) => !arg.startsWith('--'))
  const tailIndex = argv.indexOf('--tail')
  const rawTail = tailIndex >= 0 ? Number(argv[tailIndex + 1]) : Number.NaN
  return {
    reportPath: positional[0] ?? process.env['E2E_RAN_REPORT'] ?? 'test-results-e2e.json',
    tail: Number.isFinite(rawTail) && rawTail > 0 ? Math.floor(rawTail) : DEFAULT_TAIL_LINES,
  }
}

const main = async (): Promise<void> => {
  const args = parseCliArgs(process.argv.slice(2))
  const raw = await readFile(args.reportPath, 'utf8').catch(() => undefined)

  if (raw === undefined) {
    // Not an error: an earlier step can fail long before Playwright runs.
    console.log(
      `No E2E report at ${args.reportPath} — the run did not get far enough to write one.`
    )
    return
  }

  const parsed = ((): JsonReport | undefined => {
    try {
      return JSON.parse(raw) as JsonReport
    } catch {
      return undefined
    }
  })()

  if (parsed === undefined) {
    console.log(`E2E report at ${args.reportPath} is not valid JSON — skipping the failure detail.`)
    return
  }

  for (const line of renderReport(collectFailures(parsed), args.reportPath, args.tail)) {
    console.log(line)
  }
}

if (import.meta.main) {
  await main()
}
