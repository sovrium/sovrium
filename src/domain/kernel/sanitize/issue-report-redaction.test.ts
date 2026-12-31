/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  REDACTED_REPORT_VALUE,
  isSecretKeyName,
  redactIssueReportText,
} from './issue-report-redaction'

describe('redactIssueReportText', () => {
  test.each([
    ['API_KEY=sk-live-123', `API_KEY=${REDACTED_REPORT_VALUE}`],
    ['BETTER_AUTH_SECRET: abc123', `BETTER_AUTH_SECRET: ${REDACTED_REPORT_VALUE}`],
    ['{"password": "hunter2"}', `{"password": "${REDACTED_REPORT_VALUE}"}`],
    ['access_token=xyz&page=2', `access_token=${REDACTED_REPORT_VALUE}&page=2`],
    ['x-api-key=abc', `x-api-key=${REDACTED_REPORT_VALUE}`],
    ['AUTH_TOKEN=abc', `AUTH_TOKEN=${REDACTED_REPORT_VALUE}`],
  ])('masks the value of a secret key: %s', (input, expected) => {
    expect(redactIssueReportText(input)).toBe(expected)
  })

  test('masks bearer and basic credentials', () => {
    const out = redactIssueReportText('Authorization: Bearer eyJhbGciOi.abc.def')
    expect(out).not.toContain('eyJhbGciOi')
    expect(redactIssueReportText('sent Basic dXNlcjpwYXNz')).toBe(
      `sent Basic ${REDACTED_REPORT_VALUE}`
    )
  })

  test('masks every pair of a cookie header line', () => {
    const out = redactIssueReportText('Cookie: session=abc; csrf=def\nnext line')
    expect(out).toBe(`Cookie: ${REDACTED_REPORT_VALUE}\nnext line`)
  })

  test('masks the password of a URL with credentials', () => {
    const out = redactIssueReportText('connecting to postgres://app:s3cr3t@db:5432/app failed')
    expect(out).toBe('connecting to postgres://app:***@db:5432/app failed')
  })

  test('masks email addresses', () => {
    expect(redactIssueReportText('user claire@atelier.example not found')).toBe(
      'user c•••@atelier.example not found'
    )
  })

  test('masks an address with a single-label domain or letters beyond ASCII', () => {
    expect(
      redactIssueReportText('RCPT TO:<root@localhost> refused for élodie@exemple.example')
    ).toBe('RCPT TO:<r•••@localhost> refused for é•••@exemple.example')
  })

  test('masks every address of a 1 MiB text within the one-second separation budget', () => {
    const text = 'ada@example.org '.repeat(1 << 16)
    const fastest = Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now()
        redactIssueReportText(text)
        return performance.now() - started
      })
    )
    expect(redactIssueReportText(text)).toBe('a•••@example.org '.repeat(1 << 16))
    expect(fastest).toBeLessThan(1000)
  })

  test('masks bound query values in a failed-query dump', () => {
    const out = redactIssueReportText(
      'Failed query: select 1\nparams: alice,42\n    at x (src/a.ts:1:1)'
    )
    expect(out).not.toContain('alice')
  })

  test('leaves ordinary text, stack frames and harmless keys alone', () => {
    const text =
      'TypeError: x is undefined\n    at run (src/cli/index.ts:12:5)\nauthor=Basile monkey=1'
    expect(redactIssueReportText(text)).toBe(text)
  })
})

describe('isSecretKeyName', () => {
  test('recognises credential key names but not look-alikes', () => {
    expect(isSecretKeyName('STRIPE_SECRET_KEY')).toBe(true)
    expect(isSecretKeyName('database_url')).toBe(true)
    expect(isSecretKeyName('SENTRY_DSN')).toBe(true)
    expect(isSecretKeyName('keyboard')).toBe(false)
    expect(isSecretKeyName('author')).toBe(false)
  })
})

describe('redactIssueReportText and $env references', () => {
  test('keeps an $env reference at a credential key, and masks a literal there', () => {
    expect(redactIssueReportText('token: $env.PAYMENTS_TOKEN')).toBe('token: $env.PAYMENTS_TOKEN')
    expect(redactIssueReportText('password: hunter2-Lumen')).toBe(
      `password: ${REDACTED_REPORT_VALUE}`
    )
  })
})

describe('redactIssueReportText and config structure', () => {
  test('leaves an auth block and the key on its next line intact', () => {
    const flow = 'auth:\n  strategies: [{ type: emailAndPassword }]'
    expect(redactIssueReportText(flow)).toBe(flow)
    const block = 'auth:\n  strategies:\n    - type: emailAndPassword'
    expect(redactIssueReportText(block)).toBe(block)
  })

  test('leaves the key after a `basic` or `bearer` connection type intact', () => {
    const basic = 'type: basic\n    props:\n      username: $env.ACCOUNTING_USER'
    expect(redactIssueReportText(basic)).toBe(basic)
    const bearer = 'type: bearer\n    props:'
    expect(redactIssueReportText(bearer)).toBe(bearer)
  })

  test('leaves a secret-named key holding a structure intact', () => {
    const inline = 'auth: { strategies: [{ type: emailAndPassword }] }'
    expect(redactIssueReportText(inline)).toBe(inline)
    const list = 'auth: [emailAndPassword]'
    expect(redactIssueReportText(list)).toBe(list)
  })

  test.each([
    ['auth_token: abc', `auth_token: ${REDACTED_REPORT_VALUE}`],
    ['password=x', `password=${REDACTED_REPORT_VALUE}`],
    ['token: "x"', `token: "${REDACTED_REPORT_VALUE}"`],
    ['auth:\n  password: hunter2', `auth:\n  password: ${REDACTED_REPORT_VALUE}`],
  ])('still masks a credential on its own line: %s', (input, expected) => {
    expect(redactIssueReportText(input)).toBe(expected)
  })
})
