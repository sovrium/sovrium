/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReminderDue, remindersSentTo, signatureReminderMail } from './signature-reminder-service'

const HOUR = 3_600_000
const BASE = {
  lastNotifiedAtMs: 0,
  everyMs: HOUR,
  expiresAtMs: 30 * 24 * HOUR,
  nowMs: HOUR,
  sent: 0,
  max: 2,
}

describe('isReminderDue', () => {
  test('a signer quiet for the whole interval is due', () => {
    expect(isReminderDue(BASE)).toBe(true)
  })

  test('not before the interval has passed', () => {
    expect(isReminderDue({ ...BASE, nowMs: HOUR - 1 })).toBe(false)
  })

  test('never past max', () => {
    expect(isReminderDue({ ...BASE, sent: 1 })).toBe(true)
    expect(isReminderDue({ ...BASE, sent: 2 })).toBe(false)
  })

  test('never once the deadline has passed', () => {
    expect(isReminderDue({ ...BASE, expiresAtMs: HOUR })).toBe(false)
    expect(isReminderDue({ ...BASE, expiresAtMs: undefined })).toBe(true)
  })

  test('never to a signer who was never sent her link', () => {
    expect(isReminderDue({ ...BASE, lastNotifiedAtMs: undefined })).toBe(false)
  })
})

describe('remindersSentTo', () => {
  test("counts only the signer's own reminded events", () => {
    const events = [
      { type: 'sent' },
      { type: 'reminded', signer: 'employee' },
      { type: 'reminded', signer: 'manager' },
      { type: 'signed', signer: 'employee' },
      { type: 'reminded', signer: 'employee' },
    ]
    expect(remindersSentTo(events, 'employee')).toBe(2)
    expect(remindersSentTo(events, 'manager')).toBe(1)
    expect(remindersSentTo(events, 'witness')).toBe(0)
  })
})

describe('signatureReminderMail', () => {
  const mail = signatureReminderMail({
    appName: 'HR',
    displayName: 'Ada <Lovelace>',
    link: 'https://hr.example.com/sign/abc"def',
    expiresAt: '2026-12-01T00:00:00.000Z',
  })

  test('carries the link, says the old one stopped working, and when this one ends', () => {
    expect(mail.subject).toBe('HR: reminder, a document is waiting for your signature')
    expect(mail.text).toContain('https://hr.example.com/sign/abc"def')
    expect(mail.text).toContain('no longer works')
    expect(mail.text).toContain('Tue, 01 Dec 2026')
  })

  test('escapes the name and the link in the HTML part', () => {
    expect(mail.html).toContain('Ada &lt;Lovelace&gt;')
    expect(mail.html).not.toContain('abc"def')
  })

  test("heads the subject with the app's display name verbatim, as the invitation does", () => {
    const named = signatureReminderMail({
      ...{ appName: 'Meridian People', displayName: '', link: 'https://x.example/sign/t' },
      expiresAt: undefined,
    })
    expect(named.subject).toBe(
      'Meridian People: reminder, a document is waiting for your signature'
    )
  })

  test('greets without a name when none was frozen', () => {
    const anonymous = signatureReminderMail({
      ...{ appName: 'HR', displayName: '', link: 'https://x.example/sign/t' },
      expiresAt: undefined,
    })
    expect(anonymous.text.startsWith('Hello,')).toBe(true)
    expect(anonymous.text).not.toContain('works until')
  })
})
