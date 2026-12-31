/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailSendFailure } from './email-sender-live'

describe('emailSendFailure', () => {
  test('masks the refused recipient and keeps the SMTP codes and the domain', () => {
    const failure = emailSendFailure(
      new Error('550 5.1.1 <ada.lovelace@example.com>: Recipient address rejected')
    )
    expect(failure.message).toBe('550 5.1.1 <a•••@example.com>: Recipient address rejected')
    expect(failure.message).not.toContain('ada.lovelace')
  })

  test('masks every address in a non-Error rejection too', () => {
    const failure = emailSendFailure(
      "Can't send mail - all recipients were rejected: bob@corp.example, eve@corp.example"
    )
    expect(failure.message).toBe(
      "Can't send mail - all recipients were rejected: b•••@corp.example, e•••@corp.example"
    )
  })

  test('leaves a message with no address unchanged and keeps the cause', () => {
    const cause = new Error('421 4.7.0 Try again later')
    const failure = emailSendFailure(cause)
    expect(failure.message).toBe('421 4.7.0 Try again later')
    expect(failure.cause).toBe(cause)
  })
})
