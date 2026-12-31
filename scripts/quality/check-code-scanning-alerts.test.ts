/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkCodeScanningAlerts,
  describeAlert,
  isBlockingAlert,
  reportVerdict,
  verdictFrom,
  type CodeScanningAlert,
} from './check-code-scanning-alerts'

/**
 * Behavioural contract for the release-time code-scanning gate.
 *
 * The asymmetry is the whole design and is what these tests pin: a RED scan
 * stops the release, but an UNREACHABLE API does not. Getting that backwards in
 * either direction is a real failure — fail-open on red ships a known
 * vulnerability, fail-closed on unknown makes every GitHub hiccup a release
 * outage. A 403 is the case that tempts you to conflate them, because it
 * arrives looking like a clean empty result.
 *
 * `fetch` is injected rather than mocked globally: `mock.module` contaminates
 * Bun's module cache process-wide for every other test file in the run.
 */

const alert = (overrides: Partial<CodeScanningAlert> = {}): CodeScanningAlert => ({
  number: 34,
  state: 'open',
  html_url: 'https://github.com/sovrium/sovrium/security/code-scanning/34',
  rule: { id: 'js/regex-injection', severity: 'error', security_severity_level: 'high' },
  most_recent_instance: {
    location: { path: 'scripts/build/ensure-binary.ts', start_line: 153 },
  },
  ...overrides,
})

/**
 * A fetch stub that answers with a fixed status and body.
 *
 * Cast because Bun's `typeof fetch` carries a `preconnect` property that a
 * plain async function cannot satisfy; the gate only ever calls the function.
 */
const stubFetch = (status: number, body: unknown): typeof fetch =>
  (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch

describe('isBlockingAlert — two independent severity axes', () => {
  test('blocks on high security severity', () => {
    expect(isBlockingAlert(alert({ rule: { id: 'x', security_severity_level: 'high' } }))).toBe(
      true
    )
  })

  test('blocks on critical security severity', () => {
    expect(isBlockingAlert(alert({ rule: { id: 'x', security_severity_level: 'critical' } }))).toBe(
      true
    )
  })

  test('blocks on error rule severity even with NO security severity', () => {
    // A correctness query carries only `rule.severity`. Checking the security
    // axis alone would silently ignore half the catalogue.
    expect(isBlockingAlert(alert({ rule: { id: 'x', severity: 'error' } }))).toBe(true)
  })

  test('does not block on medium/low security severity', () => {
    expect(isBlockingAlert(alert({ rule: { id: 'x', security_severity_level: 'medium' } }))).toBe(
      false
    )
    expect(isBlockingAlert(alert({ rule: { id: 'x', security_severity_level: 'low' } }))).toBe(
      false
    )
  })

  test('does not block on warning or note rule severity', () => {
    expect(isBlockingAlert(alert({ rule: { id: 'x', severity: 'warning' } }))).toBe(false)
    expect(isBlockingAlert(alert({ rule: { id: 'x', severity: 'note' } }))).toBe(false)
  })

  test('severity comparison is case-insensitive', () => {
    expect(isBlockingAlert(alert({ rule: { id: 'x', security_severity_level: 'HIGH' } }))).toBe(
      true
    )
  })

  test('an alert with no rule metadata does not block', () => {
    expect(isBlockingAlert({ number: 1 })).toBe(false)
  })
})

describe('verdictFrom — red blocks, unknown does not', () => {
  test('200 with a blocking alert blocks', () => {
    const verdict = verdictFrom(200, [alert()])
    expect(verdict.kind).toBe('blocked')
  })

  test('200 with only low-severity alerts is clean', () => {
    const verdict = verdictFrom(200, [alert({ rule: { id: 'x', severity: 'note' } })])
    expect(verdict).toEqual({ kind: 'clean', total: 1 })
  })

  test('200 with an empty list is clean', () => {
    expect(verdictFrom(200, [])).toEqual({ kind: 'clean', total: 0 })
  })

  test('403 is UNAUTHORISED, not clean and not unknown — and names the scope', () => {
    // The case that tempts conflation: a 403 body is not an alert list, and
    // treating "cannot read" as "nothing to read" would silently disarm the gate.
    // Nor is it GitHub being down: the token is ours, so it fails closed.
    const verdict = verdictFrom(403, { message: 'Resource not accessible' })
    expect(verdict.kind).toBe('unauthorised')
    expect(verdict.kind === 'unauthorised' && verdict.reason).toContain('public_repo')
  })

  test('401 is unauthorised', () => {
    expect(verdictFrom(401, { message: 'Bad credentials' }).kind).toBe('unauthorised')
  })

  test('404 is unknown and names the likely cause', () => {
    const verdict = verdictFrom(404, { message: 'Not Found' })
    expect(verdict.kind).toBe('unknown')
    expect(verdict.kind === 'unknown' && verdict.reason).toContain('404')
  })

  test('500 is unknown', () => {
    expect(verdictFrom(500, undefined).kind).toBe('unknown')
  })

  test('200 with a non-array body is unknown, never clean', () => {
    // An HTML error page or a JSON object would otherwise `.filter` to zero
    // blocking alerts and read as a pass.
    expect(verdictFrom(200, { message: 'nope' }).kind).toBe('unknown')
    expect(verdictFrom(200, undefined).kind).toBe('unknown')
  })
})

/** Collect the lines a verdict renders, so the CI annotations can be asserted. */
const capture = (): { readonly lines: string[]; readonly log: (line: string) => void } => {
  const lines: string[] = []
  return { lines, log: (line) => void lines.push(line) }
}

describe('reportVerdict — exit codes', () => {
  test('clean exits 0', () => {
    const { log } = capture()
    expect(reportVerdict({ kind: 'clean', total: 3 }, { log })).toBe(0)
  })

  test('unknown exits 0 and emits a CI warning annotation', () => {
    const { lines, log } = capture()
    expect(reportVerdict({ kind: 'unknown', reason: 'HTTP 503' }, { log })).toBe(0)
    expect(lines[1]).toContain('::warning::')
  })

  test('unauthorised exits 1 with an error annotation', () => {
    const { lines, log } = capture()
    expect(reportVerdict({ kind: 'unauthorised', reason: 'HTTP 403' }, { log })).toBe(1)
    expect(lines[1]).toContain('::error::')
  })

  test('every verdict prints its one-line summary first', () => {
    const verdicts = [
      [{ kind: 'clean', total: 2 }, 'alerts: 2'],
      [{ kind: 'blocked', blocking: [alert()] }, 'alerts: 1 blocking'],
      [{ kind: 'unauthorised', reason: 'HTTP 403' }, 'unauthorised'],
      [{ kind: 'unknown', reason: 'HTTP 503' }, 'skipped'],
    ] as const
    for (const [verdict, expected] of verdicts) {
      const { lines, log } = capture()
      reportVerdict(verdict, { log })
      expect(lines[0]).toStartWith('Code-scanning verdict: ')
      expect(lines[0]).toContain(expected)
    }
  })

  test('blocked exits 1, emits an error annotation, and lists each alert', () => {
    const { lines, log } = capture()
    expect(reportVerdict({ kind: 'blocked', blocking: [alert()] }, { log })).toBe(1)
    expect(lines[1]).toContain('::error::')
    expect(lines.join('\n')).toContain('js/regex-injection')
    expect(lines.join('\n')).toContain('ensure-binary.ts:153')
  })

  test('the blocked output states that the scan lags the release', () => {
    // Without this the green case reads as "this release was scanned", which it
    // never is.
    const { lines, log } = capture()
    reportVerdict({ kind: 'blocked', blocking: [alert()] }, { log })
    expect(lines.join('\n')).toContain('last SCANNED state')
  })
})

describe('describeAlert', () => {
  test('names the rule, severity, location and URL', () => {
    expect(describeAlert(alert())).toBe(
      '#34 js/regex-injection [high] scripts/build/ensure-binary.ts:153 https://github.com/sovrium/sovrium/security/code-scanning/34'
    )
  })

  test('degrades gracefully when the location is absent', () => {
    expect(describeAlert({ number: 7, rule: { id: 'js/xss' } })).toContain('location unknown')
  })
})

describe('checkCodeScanningAlerts — end to end with an injected fetch', () => {
  test('a missing token is unauthorised, never clean', () => {
    // A release job whose secret failed to interpolate must not read as a pass.
    return expect(checkCodeScanningAlerts({ token: undefined })).resolves.toMatchObject({
      kind: 'unauthorised',
    })
  })

  test('an empty token is unauthorised', async () => {
    const verdict = await checkCodeScanningAlerts({ token: '' })
    expect(verdict.kind).toBe('unauthorised')
  })

  test('a blocking alert comes back as blocked', async () => {
    const verdict = await checkCodeScanningAlerts({
      token: 't',
      fetchImpl: stubFetch(200, [alert()]),
    })
    expect(verdict.kind).toBe('blocked')
  })

  test('a network throw is unknown, not a crash', async () => {
    const verdict = await checkCodeScanningAlerts({
      token: 't',
      fetchImpl: (() => {
        throw new Error('getaddrinfo ENOTFOUND api.github.com')
      }) as unknown as typeof fetch,
    })
    expect(verdict.kind).toBe('unknown')
    expect(verdict.kind === 'unknown' && verdict.reason).toContain('ENOTFOUND')
  })

  test('an unparseable 200 body is unknown', async () => {
    const verdict = await checkCodeScanningAlerts({
      token: 't',
      fetchImpl: stubFetch(200, '<html>proxy error</html>'),
    })
    expect(verdict.kind).toBe('unknown')
  })

  test('the request targets the open alerts of the configured repository', async () => {
    const seen: string[] = []
    await checkCodeScanningAlerts({
      repository: 'acme/widget',
      token: 't',
      fetchImpl: (async (url: string) => {
        seen.push(String(url))
        return new Response('[]', { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(seen[0]).toContain('/repos/acme/widget/code-scanning/alerts')
    expect(seen[0]).toContain('state=open')
  })
})
