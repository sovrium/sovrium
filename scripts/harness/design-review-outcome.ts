/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one Impeccable run MEANS, and how the review prints it.
 *
 * ## Why "could not look" is its own outcome
 *
 * `impeccable detect <url>` swallows a failed navigation: it writes
 * `Error: <message>` to stderr, exits 0, and prints nothing on stdout — the same
 * exit code and the same empty stdout as a page with no findings. Parsed as
 * `[]`, it would print `(clean)`. A page served with the dev live-reload stream
 * is one way there: the stream (`/__sovrium_dev/reload`, an SSE response that
 * never closes) keeps the page from puppeteer's `networkidle0`, and the 30 s
 * navigation timeout fires.
 *
 * So a run is classified before its findings are believed. A run that did not
 * look at the page is INVALID — never a zero — and an invalid page makes the
 * whole review exit non-zero, `--strict` or not: an advisory tool may shrug at
 * findings, it may not shrug at not having looked.
 *
 * Pure and synchronous — the process that produced the run is the caller's;
 * this module only reads its three outputs.
 */

/** A single anti-pattern finding emitted by `impeccable detect --json`. */
export interface Finding {
  readonly antipattern: string
  readonly name: string
  readonly description: string
  readonly severity: string
  readonly file: string
  readonly line: number
  readonly snippet: string
}

/** The three things a finished `impeccable detect` process leaves behind. */
export interface ScannerRun {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Why a page was not looked at. `unsettled` is the navigation class — the page
 * never reached load (a timeout, a stream that never closes, a refused
 * connection); `scanner` is everything else that stopped the scanner itself.
 */
export interface InvalidScan {
  readonly cause: 'unsettled' | 'scanner'
  readonly reason: string
}

export type ScanOutcome =
  | { readonly kind: 'scanned'; readonly findings: readonly Finding[] }
  | ({ readonly kind: 'invalid' } & InvalidScan)

/** Impeccable reports a per-URL failure as one `Error: <message>` stderr line. */
const SCANNER_ERROR_LINE = /^Error: (.+)$/m

/** Messages that mean the page never finished loading, rather than the scanner broke. */
const NAVIGATION_FAILURE = /timeout|timed out|navigation|net::ERR_/i

const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? ''

const invalid = (cause: InvalidScan['cause'], reason: string): ScanOutcome => ({
  kind: 'invalid',
  cause,
  reason,
})

/**
 * Classify one finished run.
 *
 * Checked in this order, each one a way the run can fail to have looked:
 *
 * 1. an `Error:` line on stderr — Impeccable's own "I could not scan this URL",
 *    which it reports with exit 0;
 * 2. an exit code other than 0 (clean) or 2 (findings present);
 * 3. stdout that is not a JSON array;
 * 4. exit 2 with no findings printed — the process claims findings it never
 *    showed, so its stdout cannot be the page's result.
 */
export function classifyScannerRun(run: ScannerRun): ScanOutcome {
  const errorLine = SCANNER_ERROR_LINE.exec(run.stderr)?.[1]?.trim()
  if (errorLine !== undefined) {
    return invalid(NAVIGATION_FAILURE.test(errorLine) ? 'unsettled' : 'scanner', errorLine)
  }
  if (run.exitCode !== 0 && run.exitCode !== 2) {
    const detail = firstLine(run.stderr)
    return invalid(
      'scanner',
      `impeccable exited ${run.exitCode}${detail === '' ? '' : `: ${detail}`}`
    )
  }
  const stdout = run.stdout.trim()
  let parsed: unknown = []
  if (stdout.length > 0) {
    try {
      parsed = JSON.parse(stdout)
    } catch (cause) {
      return invalid('scanner', `unparsable scanner output: ${String(cause)}`)
    }
  }
  if (!Array.isArray(parsed)) return invalid('scanner', 'scanner output is not a findings array')
  if (run.exitCode === 2 && parsed.length === 0) {
    return invalid('scanner', 'impeccable exited 2 (findings present) but printed none')
  }
  return { kind: 'scanned', findings: parsed as Finding[] }
}

/** The scanner process itself ran past its own deadline — the page never let it finish. */
export const scannerTimedOut = (timeoutMs: number): ScanOutcome =>
  invalid('unsettled', `scanner did not finish within ${timeoutMs} ms`)

/**
 * A scan that ran, but against an error page: the scanned document answered
 * 4xx/5xx through the proxy, so its findings describe the error page. Any other
 * outcome, and an unknown status, pass through unchanged.
 */
export function withDocumentStatus(outcome: ScanOutcome, status: number | undefined): ScanOutcome {
  if (outcome.kind !== 'scanned' || status === undefined || status < 400) return outcome
  return invalid('unsettled', `page answered HTTP ${status}`)
}

/** The one line an invalid page prints, in both output modes. */
export const formatInvalidLine = (scan: InvalidScan): string =>
  `SCAN INVALID — ${scan.cause === 'unsettled' ? 'page did not settle' : 'scanner failed'} (${scan.reason})`

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

export interface PageResult {
  /** Fixture id (`foundations` / `ui-kit`) or, for a `--url` target, the URL itself. */
  readonly page: string
  readonly route: string
  /**
   * Present ONLY for `--url` targets. Fixture results keep their historical
   * `{page, route, findings}` shape byte-for-byte, since `JSON.stringify` omits an
   * undefined key.
   */
  readonly url?: string
  readonly findings: readonly Finding[]
  /** Present ONLY when the page was not looked at; `findings` is then empty and means nothing. */
  readonly invalid?: InvalidScan
}

/** Build a result from a classified outcome. */
export const toPageResult = (
  target: Omit<PageResult, 'findings' | 'invalid'>,
  outcome: ScanOutcome
): PageResult =>
  outcome.kind === 'scanned'
    ? { ...target, findings: outcome.findings }
    : { ...target, findings: [], invalid: { cause: outcome.cause, reason: outcome.reason } }

/** `foundations (/foundations)` for a fixture, the bare URL for a `--url` target. */
export function formatTargetLabel(result: PageResult): string {
  return result.url === undefined ? `${result.page} (${result.route})` : result.url
}

/**
 * `pages scanned N / invalid M`. N counts the pages actually looked at, M the
 * ones that were not, so N + M is the number of targets.
 */
export function formatPageTally(results: readonly PageResult[]): string {
  const invalidCount = results.filter((r) => r.invalid !== undefined).length
  return `pages scanned ${results.length - invalidCount} / invalid ${invalidCount}`
}

/** The review's exit code: invalid pages always fail; actionable findings fail under `--strict`. */
export function reviewExitCode(
  results: readonly PageResult[],
  strict: boolean,
  benign: ReadonlySet<string>
): number {
  if (results.some((r) => r.invalid !== undefined)) return 1
  if (strict && results.some((r) => r.findings.some((f) => !benign.has(f.antipattern)))) return 1
  return 0
}

const printPage = (result: PageResult, benign: ReadonlySet<string>): void => {
  if (result.invalid !== undefined) {
    console.log(`\n=== ${formatTargetLabel(result)} — not scanned ===`)
    console.log(`  ${formatInvalidLine(result.invalid)}`)
    return
  }
  const counts = new Map<string, number>()
  for (const f of result.findings) counts.set(f.antipattern, (counts.get(f.antipattern) ?? 0) + 1)

  console.log(`\n=== ${formatTargetLabel(result)} — ${result.findings.length} finding(s) ===`)
  if (result.findings.length === 0) {
    console.log('  (clean — no anti-patterns detected)')
    return
  }
  for (const [antipattern, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${count}x ${antipattern}${benign.has(antipattern) ? ' [expected/benign]' : ''}`)
  }
  console.log('  ---')
  for (const f of result.findings) {
    console.log(
      `  [${f.severity}] ${f.antipattern}${benign.has(f.antipattern) ? ' [benign]' : ''}: ${f.snippet}`
    )
  }
}

export function printHumanReport(
  results: readonly PageResult[],
  benign: ReadonlySet<string>
): void {
  for (const result of results) printPage(result, benign)

  const findings = results.flatMap((r) => r.findings)
  const totalBenign = findings.filter((f) => benign.has(f.antipattern)).length
  console.log(
    `\nSummary: ${findings.length} finding(s), ${findings.length - totalBenign} actionable, ${totalBenign} expected/benign — ${formatPageTally(results)}.`
  )
  const invalidPages = results.filter((r) => r.invalid !== undefined)
  if (invalidPages.length > 0) {
    console.log(
      `${invalidPages.length} page(s) were NOT looked at; their zero findings mean nothing. Exit 1.`
    )
  }
}
