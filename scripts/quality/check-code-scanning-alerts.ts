#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Release gate: refuse to cut a release while GitHub code scanning has an OPEN
 * high-severity alert on this repository.
 *
 * WHY THIS EXISTS
 * ---------------
 * CodeQL runs on GitHub (default setup) and nowhere else. `bun run quality`
 * cannot see its findings, and the ESLint rules that close these classes only
 * catch the shapes already met. Without this step the feedback loop is "a human
 * remembers to open the Security tab".
 *
 * WHERE IT RUNS — before the tag is pushed
 * ----------------------------------------
 * In `ci.yml`'s `Release Gates` job, which `Cut the Release` needs, so it always
 * precedes the release commit: a gate that aborts after the tag has moved is
 * worse than no gate.
 *
 * WHAT IT ASSERTS — AND WHAT IT HONESTLY CANNOT
 * ---------------------------------------------
 * CodeQL scans `main` after a push, and nothing here waits for the scan of the
 * commit being released. So this gate asserts:
 *
 *     "the last SCANNED state of main is clean"
 *
 * It does NOT assert "this release is clean". What it buys is that a release
 * never stacks on top of a known-open high-severity alert.
 *
 * FAIL-CLOSED ON RED AND ON OUR OWN TOKEN, FAIL-OPEN ON GITHUB
 * ------------------------------------------------------------
 * Three different states, and conflating any two would be a mistake:
 *
 *   HTTP 200 + qualifying alerts  -> exit 1. The release stops.
 *   HTTP 200 + none               -> exit 0.
 *   HTTP 401 / 403, or no token   -> exit 1 (`unauthorised`). The release stops.
 *   anything else                 -> `::warning::` and exit 0 (`unknown`).
 *
 * A 401/403 is OUR problem, not GitHub's: the token is missing, revoked, or
 * lacks the scope. It fails closed, with no escape hatch: the fix for a
 * 401/403 is the token's scope, never a flag that proceeds unchecked.
 *
 * Every other non-200 (5xx, a network error, a timeout, a 404) means WE DO NOT
 * KNOW, and blocking every release on GitHub's availability would make this
 * gate the outage. The warning names the status code so the silence is never
 * mistaken for a pass.
 *
 * Whatever the verdict, ONE line `Code-scanning verdict: alerts: N |
 * unauthorised | skipped` is printed, and appended to `$GITHUB_STEP_SUMMARY`
 * when the runner provides one, so the release summary always says what was
 * actually checked.
 *
 * The token is `CODE_SCANNING_TOKEN`: the job's own `github.token` with
 * `security-events: read` in CI, or a personal token elsewhere (`public_repo` on
 * a classic one, `Code scanning alerts: Read` on a fine-grained one).
 *
 * `curl -sf` is deliberately NOT used anywhere near this: it collapses every
 * HTTP error into exit 22 with an empty body, which would make a 403 look
 * exactly like a network failure and both look like a clean scan.
 */

/** A code-scanning alert, narrowed to the fields the verdict depends on. */
export interface CodeScanningAlert {
  readonly number?: number
  readonly state?: string
  readonly html_url?: string
  readonly rule?: {
    readonly id?: string
    readonly severity?: string
    readonly security_severity_level?: string
  }
  readonly most_recent_instance?: {
    readonly location?: { readonly path?: string; readonly start_line?: number }
  }
}

/** Security severities that stop a release. */
const BLOCKING_SECURITY_SEVERITIES = new Set(['high', 'critical'])

/** Rule severities that stop a release. */
const BLOCKING_RULE_SEVERITIES = new Set(['error'])

export type Verdict =
  | { readonly kind: 'clean'; readonly total: number }
  | { readonly kind: 'blocked'; readonly blocking: readonly CodeScanningAlert[] }
  | { readonly kind: 'unauthorised'; readonly reason: string }
  | { readonly kind: 'unknown'; readonly reason: string }

/**
 * True when an alert is severe enough to stop a release.
 *
 * Two independent axes, because CodeQL populates them independently: a security
 * query carries `security_severity_level` (high/critical) while a correctness
 * query carries only `rule.severity` (error/warning/note). Checking one axis
 * alone silently ignores half the catalogue — the `js/regex-injection` alert
 * that motivated this gate is `error` severity with `high` security severity,
 * so it happens to satisfy both, and testing against it alone would not have
 * revealed the omission.
 */
export const isBlockingAlert = (alert: CodeScanningAlert): boolean => {
  const security = alert.rule?.security_severity_level?.toLowerCase()
  if (security !== undefined && BLOCKING_SECURITY_SEVERITIES.has(security)) return true
  const severity = alert.rule?.severity?.toLowerCase()
  return severity !== undefined && BLOCKING_RULE_SEVERITIES.has(severity)
}

/** One human-readable line describing an alert. */
export const describeAlert = (alert: CodeScanningAlert): string => {
  const location = alert.most_recent_instance?.location
  const where =
    location?.path === undefined
      ? 'location unknown'
      : `${location.path}:${location.start_line ?? '?'}`
  const severity = alert.rule?.security_severity_level ?? alert.rule?.severity ?? 'unrated'
  return `#${alert.number ?? '?'} ${alert.rule?.id ?? 'unknown-rule'} [${severity}] ${where} ${alert.html_url ?? ''}`.trimEnd()
}

/** Turn a fetched response into a verdict. */
export const verdictFrom = (status: number, body: unknown): Verdict => {
  if (status === 401 || status === 403) {
    return {
      kind: 'unauthorised',
      reason:
        `HTTP ${status} — the token cannot read code-scanning alerts; a job needs ` +
        '`security-events: read`, a classic PAT needs `public_repo`, a fine-grained one ' +
        'needs `Code scanning alerts: Read`',
    }
  }
  if (status !== 200) {
    const hint =
      status === 404 ? ' — repository or code scanning not found (is default setup enabled?)' : ''
    return { kind: 'unknown', reason: `HTTP ${status}${hint}` }
  }
  if (!Array.isArray(body)) {
    return { kind: 'unknown', reason: 'HTTP 200 but the response body was not an array' }
  }
  const alerts = body as readonly CodeScanningAlert[]
  const blocking = alerts.filter(isBlockingAlert)
  return blocking.length > 0
    ? { kind: 'blocked', blocking }
    : { kind: 'clean', total: alerts.length }
}

export interface GateOptions {
  readonly repository?: string
  readonly token?: string
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch
}

/**
 * Deadline for the GitHub API call (SC3).
 *
 * This is a RELEASE GATE, and without a deadline a stalled socket hangs it
 * forever: the release neither proceeds nor fails, and the only symptom is a
 * job that never finishes. 15 s is many times a healthy response for a single
 * 100-item alert listing, so a slower answer is a network fault rather than a
 * slow API.
 *
 * The abort surfaces in the same `catch` as any other transport error, so the
 * gate's documented fail-OPEN policy is unchanged — an infrastructure failure
 * still yields `unknown` and still proceeds with a warning. It simply reaches
 * that verdict in 15 s instead of never.
 */
export const GITHUB_API_TIMEOUT_MS = 15_000

/** Query GitHub and produce a verdict. Never throws — a thrown error is `unknown`. */
export const checkCodeScanningAlerts = async (options: GateOptions = {}): Promise<Verdict> => {
  const repository = options.repository ?? 'sovrium/sovrium'
  const { token } = options
  if (token === undefined || token === '') {
    return { kind: 'unauthorised', reason: 'no CODE_SCANNING_TOKEN in the environment' }
  }

  const url = `https://api.github.com/repos/${repository}/code-scanning/alerts?state=open&per_page=100`
  const doFetch = options.fetchImpl ?? fetch

  try {
    const response = await doFetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'sovrium-release-gate',
      },
      signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
    })
    // A non-200 body is often HTML or a JSON error object; parsing must not
    // convert "we got a 403" into "we crashed".
    const body = await response.json().catch(() => undefined)
    return verdictFrom(response.status, body)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { kind: 'unknown', reason: `request failed: ${message}` }
  }
}

/** The one-line verdict the release summary carries, whatever happened. */
export const summaryLine = (verdict: Verdict): string => {
  switch (verdict.kind) {
    case 'clean':
      return `Code-scanning verdict: alerts: ${verdict.total} (none blocking)`
    case 'blocked':
      return `Code-scanning verdict: alerts: ${verdict.blocking.length} blocking`
    case 'unauthorised':
      return `Code-scanning verdict: unauthorised (${verdict.reason})`
    case 'unknown':
      return `Code-scanning verdict: skipped (${verdict.reason})`
  }
}

export interface ReportOptions {
  readonly log?: (line: string) => void
}

/** Render a verdict for CI output. Returns the process exit code. */
export const reportVerdict = (verdict: Verdict, options: ReportOptions = {}): number => {
  const log = options.log ?? console.log
  log(summaryLine(verdict))
  switch (verdict.kind) {
    case 'clean':
      log(`Code scanning: ${verdict.total} open alert(s), none at error/high severity.`)
      return 0
    case 'unauthorised':
      log(
        `::error::Code-scanning gate is UNAUTHORISED (${verdict.reason}). Refusing to release: ` +
          'a token problem is ours to fix, and proceeding would ship with the alert check unperformed.'
      )
      return 1
    case 'unknown':
      log(
        `::warning::Code-scanning gate could not read alerts (${verdict.reason}). ` +
          'Proceeding — an infrastructure failure is not evidence of a clean scan, ' +
          'and it is not evidence of a vulnerability either. Check the Security tab by hand.'
      )
      return 0
    case 'blocked':
      log(
        `::error::${verdict.blocking.length} open code-scanning alert(s) at error/high severity. Refusing to release.`
      )
      verdict.blocking.forEach((alert) => log(`  ${describeAlert(alert)}`))
      log('')
      log('Fix the alert, or dismiss it on GitHub with a written justification')
      log('explaining why the sanitizer CodeQL cannot see is sound, then re-run.')
      log('NOTE: this gate reads the last SCANNED state of main, which may not')
      log('include the commits being released.')
      return 1
  }
}

if (import.meta.main) {
  const verdict = await checkCodeScanningAlerts({
    repository: process.env['CODE_SCANNING_REPOSITORY'],
    token: process.env['CODE_SCANNING_TOKEN'],
  })
  const summaryFile = process.env['GITHUB_STEP_SUMMARY']
  if (summaryFile !== undefined && summaryFile !== '') {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(summaryFile, `${summaryLine(verdict)}\n`)
  }
  process.exit(reportVerdict(verdict))
}
