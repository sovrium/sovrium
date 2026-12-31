/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answerByLine,
  isReminderDue,
  nextReminderAtMs,
  reminderPlanOf,
  rescheduledReminderAtMs,
} from './approval-reminder-service'

const HOUR = 3_600_000

describe('reminderPlanOf', () => {
  test('reads every and max, max defaulting to 3', () => {
    expect(reminderPlanOf({ reminders: { every: '24h', max: 2 } })).toEqual({
      everyMs: 24 * HOUR,
      max: 2,
    })
    expect(reminderPlanOf({ reminders: { every: '90m' } })).toEqual({
      everyMs: 90 * 60_000,
      max: 3,
    })
  })

  test('declares no plan without reminders, or under an hour', () => {
    expect(reminderPlanOf({})).toBeUndefined()
    expect(reminderPlanOf({ reminders: { every: '30m' } })).toBeUndefined()
    expect(reminderPlanOf({ reminders: 'daily' })).toBeUndefined()
  })
})

describe('isReminderDue', () => {
  const plan = { everyMs: 24 * HOUR, max: 2 }
  const standing = {
    createdAtMs: 0,
    lastRemindedAtMs: undefined,
    remindersSent: 0,
    expiresAtMs: undefined,
  }

  test('due once every has passed since the request, then since the last reminder', () => {
    expect(isReminderDue(plan, standing, 23 * HOUR)).toBe(false)
    expect(isReminderDue(plan, standing, 24 * HOUR)).toBe(true)
    const reminded = { ...standing, lastRemindedAtMs: 25 * HOUR, remindersSent: 1 }
    expect(isReminderDue(plan, reminded, 48 * HOUR)).toBe(false)
    expect(isReminderDue(plan, reminded, 49 * HOUR)).toBe(true)
  })

  test('never past max, nor at or after the deadline', () => {
    expect(isReminderDue(plan, { ...standing, remindersSent: 2 }, 100 * HOUR)).toBe(false)
    expect(isReminderDue(plan, { ...standing, expiresAtMs: 30 * HOUR }, 30 * HOUR)).toBe(false)
    expect(isReminderDue(plan, { ...standing, expiresAtMs: 30 * HOUR }, 29 * HOUR)).toBe(true)
  })
})

describe('nextReminderAtMs', () => {
  const plan = { everyMs: 3_600_000, max: 2 }

  test('falls one interval after the request or the last reminder, while reminders are left', () => {
    expect(nextReminderAtMs(plan, { fromMs: 1000, sent: 0, expiresAtMs: undefined })).toBe(
      3_601_000
    )
    expect(nextReminderAtMs(plan, { fromMs: 5000, sent: 1, expiresAtMs: undefined })).toBe(
      3_605_000
    )
  })

  test('is none once max were sent, or at or past the deadline', () => {
    expect(nextReminderAtMs(plan, { fromMs: 0, sent: 2, expiresAtMs: undefined })).toBeUndefined()
    expect(nextReminderAtMs(plan, { fromMs: 0, sent: 0, expiresAtMs: 3_600_000 })).toBeUndefined()
    expect(nextReminderAtMs(plan, { fromMs: 0, sent: 0, expiresAtMs: 3_600_001 })).toBe(3_600_000)
  })
})

describe('rescheduledReminderAtMs', () => {
  // A request raised at 0, reminded twice, the last at 10 h, stored as due at 12 h under every: 2h.
  const standing = {
    createdAtMs: 0,
    lastRemindedAtMs: 10 * HOUR,
    remindersSent: 2,
    expiresAtMs: undefined,
  }

  test('a longer every: the next due time the plan gives now, after the stored one', () => {
    const plan = { everyMs: 6 * HOUR, max: 5 }
    expect(isReminderDue(plan, standing, 12 * HOUR)).toBe(false)
    expect(rescheduledReminderAtMs(plan, standing)).toBe(16 * HOUR)
  })

  test('a max lowered to or below the reminders sent: none, so the request leaves the due read', () => {
    expect(rescheduledReminderAtMs({ everyMs: 2 * HOUR, max: 2 }, standing)).toBeUndefined()
    expect(rescheduledReminderAtMs({ everyMs: 2 * HOUR, max: 1 }, standing)).toBeUndefined()
  })

  test('counts from when the request was raised before its first reminder', () => {
    const fresh = { ...standing, lastRemindedAtMs: undefined, remindersSent: 0 }
    expect(rescheduledReminderAtMs({ everyMs: 24 * HOUR, max: 3 }, fresh)).toBe(24 * HOUR)
  })
})

describe('answerByLine', () => {
  test('states the deadline to the minute on the instance clock', () => {
    const at = Date.UTC(2026, 10, 12, 14, 31, 59)
    expect(answerByLine(at, 'Europe/Paris')).toBe('Answer by 2026-11-12 15:31 (Europe/Paris)')
    expect(answerByLine(at, 'UTC')).toBe('Answer by 2026-11-12 14:31 (UTC)')
  })
})
