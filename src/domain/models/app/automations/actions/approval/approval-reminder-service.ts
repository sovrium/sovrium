/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime } from 'effect'
import { durationToMs } from '@/domain/kernel/time/parse-duration'

/**
 * The reminders of a pending approval request, as rules.
 *
 * A request whose step declares `reminders: { every, max }` reminds its
 * approvers once `every` has passed since it was raised, then each `every`
 * after the last reminder, at most `max` times (3 by default). None is due at
 * or after its deadline. A sweep sends at most one per request: a server that
 * was down sends one when it returns, never the ones it missed. Pure.
 */

/** The reminders a request sends when `max` is not set. */
export const DEFAULT_APPROVAL_REMINDERS = 3

/** How often, and how many times, a request reminds its approvers. */
export interface ApprovalReminderPlan {
  readonly everyMs: number
  readonly max: number
}

/** The plan a step's props declare, or `undefined` when they declare none (or a malformed one). */
export const reminderPlanOf = (
  props: Readonly<Record<string, unknown>>
): ApprovalReminderPlan | undefined => {
  const { reminders } = props
  if (typeof reminders !== 'object' || reminders === null) return undefined
  const { every, max } = reminders as Readonly<Record<string, unknown>>
  const everyMs = typeof every === 'string' ? durationToMs(every) : undefined
  // The schema holds `every` to an hour at least; a value under it is never a plan.
  if (everyMs === undefined || everyMs < 3_600_000) return undefined
  const count = typeof max === 'number' && Number.isInteger(max) ? max : DEFAULT_APPROVAL_REMINDERS
  return { everyMs, max: Math.min(10, Math.max(1, count)) }
}

/** Where a pending request stands, as its row records it. */
export interface ReminderStanding {
  readonly createdAtMs: number
  readonly lastRemindedAtMs: number | undefined
  readonly remindersSent: number
  readonly expiresAtMs: number | undefined
}

/** Whether a reminder of the request is due at `nowMs`. */
export const isReminderDue = (
  plan: ApprovalReminderPlan,
  standing: ReminderStanding,
  nowMs: number
): boolean => {
  if (standing.remindersSent >= plan.max) return false
  if (standing.expiresAtMs !== undefined && nowMs >= standing.expiresAtMs) return false
  const since = standing.lastRemindedAtMs ?? standing.createdAtMs
  return nowMs - since >= plan.everyMs
}

/**
 * When a request's next reminder falls due, once `sent` reminders have gone,
 * counted from `fromMs` (when it was raised, or when the last reminder went):
 * `undefined` once `max` were sent, or when it would fall at or after the
 * deadline. Stored on the request (`next_reminder_at`), so the sweep reads
 * only the requests due, earliest first.
 */
export const nextReminderAtMs = (
  plan: ApprovalReminderPlan,
  standing: {
    readonly fromMs: number
    readonly sent: number
    readonly expiresAtMs: number | undefined
  }
): number | undefined => {
  if (standing.sent >= plan.max) return undefined
  const next = standing.fromMs + plan.everyMs
  return standing.expiresAtMs !== undefined && next >= standing.expiresAtMs ? undefined : next
}

/**
 * When a request's next reminder falls due under `plan` as it stands now,
 * counted from its last reminder (or from when it was raised): `undefined`
 * once the plan is spent. What a request listed as due but not due under the
 * current plan (a lower `max`, a longer `every`) stores instead, so it is not
 * read again on every sweep.
 */
export const rescheduledReminderAtMs = (
  plan: ApprovalReminderPlan,
  standing: ReminderStanding
): number | undefined =>
  nextReminderAtMs(plan, {
    fromMs: standing.lastRemindedAtMs ?? standing.createdAtMs,
    sent: standing.remindersSent,
    expiresAtMs: standing.expiresAtMs,
  })

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/**
 * The deadline a timed request states, `Answer by YYYY-MM-DD HH:MM (<zone>)`,
 * on the wall clock of the instance timezone, to the minute.
 */
export const answerByLine = (expiresAtMs: number, zoneId: string): string => {
  const parts = DateTime.toParts(DateTime.makeZonedUnsafe(expiresAtMs, { timeZone: zoneId }))
  const date = `${String(parts.year)}-${twoDigits(parts.month)}-${twoDigits(parts.day)}`
  return `Answer by ${date} ${twoDigits(parts.hour)}:${twoDigits(parts.minute)} (${zoneId})`
}
