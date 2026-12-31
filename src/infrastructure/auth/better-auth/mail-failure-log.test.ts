/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { logMailFailure } from './mail-failure-log'

/** Run `body` with stderr captured, restoring it afterwards (no `mock.module()`). */
const captureStderr = (body: () => void): string => {
  const err: string[] = []
  const realErr = process.stderr.write
  process.stderr.write = ((chunk: string | Uint8Array) =>
    err.push(String(chunk)) > 0) as typeof process.stderr.write
  try {
    body()
  } finally {
    process.stderr.write = realErr
  }
  return err.join('')
}

describe('logMailFailure', () => {
  test('names what failed and a masked recipient, never the address', () => {
    const stderr = captureStderr(() =>
      logMailFailure('welcome email', 'ada.lovelace@example.com', new Error('SMTP down'))
    )

    expect(stderr).toContain('[EMAIL] Failed to send welcome email to a•••@example.com')
    expect(stderr).toContain('SMTP down')
    expect(stderr).not.toContain('ada.lovelace@example.com')
  })

  test('masks every address the transport wrote into its own error, down the cause chain', () => {
    const refusal = new Error('550 5.1.1 <ada.lovelace@example.com>: Recipient address rejected')
    const wrapped = new Error(
      "Can't send mail - all recipients were rejected: ada.lovelace@example.com",
      {
        cause: refusal,
      }
    )
    const stderr = captureStderr(() =>
      logMailFailure('welcome email', 'ada.lovelace@example.com', wrapped)
    )

    expect(stderr).toContain('550 5.1.1 <a•••@example.com>: Recipient address rejected')
    expect(stderr).toContain('all recipients were rejected: a•••@example.com')
    expect(stderr).not.toContain('ada.lovelace@example.com')
  })

  test('keeps the cause the transport raised, so the failure is still logged with it', () => {
    const stderr = captureStderr(() =>
      logMailFailure(
        'OTP email',
        'bob@corp.test',
        new TypeError('connect ECONNREFUSED 127.0.0.1:587')
      )
    )

    expect(stderr).toContain('TypeError')
    expect(stderr).toContain('connect ECONNREFUSED 127.0.0.1:587')
  })

  test('masks the same address the same way, so repeated failures group', () => {
    const first = captureStderr(() => logMailFailure('OTP email', 'bob@corp.test', 'x'))
    const second = captureStderr(() => logMailFailure('OTP email', 'bob@corp.test', 'x'))

    expect(first).toContain('b•••@corp.test')
    expect(second).toContain('b•••@corp.test')
  })

  test('a value that is not an address is reduced to the mask alone', () => {
    const stderr = captureStderr(() => logMailFailure('invitation email', 'not-an-address', 'x'))

    expect(stderr).toContain('to •••')
    expect(stderr).not.toContain('not-an-address')
  })
})
