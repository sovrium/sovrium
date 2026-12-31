/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, afterEach } from 'bun:test'
import { reportUndeliverableMessage } from './undeliverable-message'
import type { SendMailOptions } from './nodemailer'

/**
 * The grammar every journal row must satisfy — the same regex
 * `specs/cli/server-logging/development-journal-format.spec.ts` asserts with,
 * restated here so a shape regression is caught in milliseconds rather than by
 * a two-minute E2E boot.
 */
const JOURNAL_LINE = /^\d{2}:\d{2}:\d{2} (?:Warning: |Error: )?\[[a-z][a-z-]*\] \S/

const originalNodeEnv = process.env.NODE_ENV

/** The variables that describe where the deployment can be reached from. */
const POSTURE_KEYS = [
  'BASE_URL',
  'SOVRIUM_BIND_HOST',
  'HOSTNAME',
  'TRUSTED_PROXY_HOPS',
  'SOVRIUM_ALLOW_INSECURE',
] as const
const originalPosture = Object.fromEntries(POSTURE_KEYS.map((key) => [key, process.env[key]]))
const originalStderrWrite = process.stderr.write.bind(process.stderr)

/**
 * Run the reporter under `nodeEnv` and return every line it wrote to stderr.
 *
 * Both branches write there — the dev journal via `renderStderr`, and the
 * production notice via the structured logger's warn sink — so one capture
 * answers for both and the test never has to know which sink was chosen.
 */
const capture = (
  options: Readonly<SendMailOptions>,
  nodeEnv: string,
  posture: Readonly<Partial<Record<(typeof POSTURE_KEYS)[number], string>>> = {}
): readonly string[] => {
  const chunks: string[] = []
  process.env.NODE_ENV = nodeEnv
  for (const key of POSTURE_KEYS) {
    const value = posture[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  process.stderr.write = ((chunk: unknown): boolean => {
    chunks.push(String(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    reportUndeliverableMessage(options)
  } finally {
    process.stderr.write = originalStderrWrite
  }
  return chunks
    .join('')
    .split('\n')
    .filter((line) => line.trim() !== '')
}

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv
  for (const key of POSTURE_KEYS) {
    const value = originalPosture[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const resetMessage: SendMailOptions = {
  to: 'admin@example.com',
  subject: 'Reset your acme password',
  text: 'Hi,\n\nReset your password by visiting this link:\nhttp://localhost:3000/reset-password?token=abc\n\nThis link will expire in 1 hour.',
}

describe('reportUndeliverableMessage — development', () => {
  test('names the recipient, the subject and the link', () => {
    const lines = capture(resetMessage, 'development')
    expect(lines.some((line) => line.includes('To: admin@example.com'))).toBe(true)
    expect(lines.some((line) => line.includes('Subject: Reset your acme password'))).toBe(true)
    expect(
      lines.some((line) => line.includes('Link: http://localhost:3000/reset-password?token=abc'))
    ).toBe(true)
  })

  test('the body itself is printed, not only its metadata', () => {
    const lines = capture(resetMessage, 'development')
    expect(lines.some((line) => line.includes('Reset your password by visiting this link:'))).toBe(
      true
    )
  })

  test('every row satisfies the journal grammar, tag lowercase', () => {
    const lines = capture(resetMessage, 'development')
    expect(lines.filter((line) => !JOURNAL_LINE.test(line))).toEqual([])
    expect(lines.some((line) => line.includes('[EMAIL]'))).toBe(false)
  })

  test('the severity word appears on the first row only (T44)', () => {
    const lines = capture(resetMessage, 'development')
    expect(lines.filter((line) => line.includes('Warning: ')).length).toBe(1)
    expect(lines[0]).toContain('Warning: ')
  })

  test('an unset NODE_ENV is a developer terminal too, not a production log', () => {
    // The `--watch` harness drops NODE_ENV entirely, so a strict
    // `=== 'development'` gate would take the whole feature away exactly where
    // it is used most.
    const lines = capture(resetMessage, '')
    expect(lines.some((line) => line.includes('Subject: Reset your acme password'))).toBe(true)
  })

  test('an HTML-only message keeps its href links and loses its stylesheet', () => {
    const lines = capture(
      {
        to: 'admin@example.com',
        subject: 'Verify',
        html: '<style>.button { color: #fff }</style><p>Hello</p><a href="https://example.com/verify?t=1">Verify</a>',
      },
      'development'
    )
    expect(lines.some((line) => line.includes('Link: https://example.com/verify?t=1'))).toBe(true)
    expect(lines.some((line) => line.includes('color: #fff'))).toBe(false)
    expect(lines.some((line) => line.includes('Hello'))).toBe(true)
  })

  test('a link is reported once however often the message repeats it', () => {
    const lines = capture(
      {
        to: 'a@b.example',
        subject: 'Twice',
        text: 'http://localhost:3000/x\nagain: http://localhost:3000/x',
      },
      'development'
    )
    expect(lines.filter((line) => line.includes('Link: ')).length).toBe(1)
  })

  test('a named address renders as name + address rather than [object Object]', () => {
    const lines = capture(
      { to: { name: 'Journal Admin', address: 'admin@example.com' }, subject: 'Hi', text: 'x' },
      'development'
    )
    expect(lines.some((line) => line.includes('To: Journal Admin <admin@example.com>'))).toBe(true)
    expect(lines.some((line) => line.includes('[object Object]'))).toBe(false)
  })
})

describe('reportUndeliverableMessage — production', () => {
  test('keeps the one-line notice and prints no body and no link', () => {
    const lines = capture(resetMessage, 'production')
    expect(lines.some((line) => line.includes('skipped sending to "admin@example.com"'))).toBe(true)
    expect(lines.some((line) => line.includes('with subject "Reset your acme password"'))).toBe(
      true
    )
    // A reset link is a bearer credential and a production log is retained.
    expect(lines.some((line) => line.includes('Link: '))).toBe(false)
    expect(lines.some((line) => line.includes('Subject: '))).toBe(false)
    expect(lines.some((line) => line.includes('To: '))).toBe(false)
  })
})

/** The one-line shape every non-local deployment must print. */
const expectOneLineNotice = (lines: readonly string[]): void => {
  expect(lines.length).toBe(1)
  expect(lines[0]).toContain('skipped sending to "admin@example.com"')
  expect(lines[0]).toContain('SMTP_HOST')
  expect(lines.some((line) => /reset-password|token=|Link: |Subject: |To: /.test(line))).toBe(false)
}

describe('reportUndeliverableMessage — a server that is not strictly local', () => {
  test('a public BASE_URL with NODE_ENV unset prints one line and no link', () => {
    expectOneLineNotice(capture(resetMessage, '', { BASE_URL: 'https://app.example.com' }))
  })

  test('a declared reverse proxy in front of a loopback socket prints one line', () => {
    expectOneLineNotice(capture(resetMessage, '', { TRUSTED_PROXY_HOPS: '1' }))
  })

  test('SOVRIUM_ALLOW_INSECURE on a public origin still prints one line', () => {
    expectOneLineNotice(
      capture(resetMessage, '', {
        BASE_URL: 'https://app.example.com',
        SOVRIUM_ALLOW_INSECURE: '1',
      })
    )
  })

  test('a wildcard bind is not local', () => {
    expectOneLineNotice(capture(resetMessage, '', { SOVRIUM_BIND_HOST: '0.0.0.0' }))
  })

  test('a link inside the subject is redacted', () => {
    const lines = capture(
      { to: 'admin@example.com', subject: 'Open https://app.example.com/x?token=1', text: 'x' },
      '',
      { BASE_URL: 'https://app.example.com' }
    )
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain('[link redacted]')
    expect(lines[0]).not.toContain('token=')
  })
})
