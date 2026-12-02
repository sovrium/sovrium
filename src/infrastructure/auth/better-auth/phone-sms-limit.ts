/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The instance's hourly ceiling on sign-in texts (`SOVRIUM_AUTH_SMS_PER_HOUR`)
 * and the notice of reaching it.
 *
 * Unset, the ceiling is 200 sign-in texts an hour; `unlimited` removes it.
 * Reaching it pauses sign-in by phone for everyone until the clock hour turns
 * (the store counts the texts of the current hour), and is told once per hour
 * per auth instance: the security event `auth.sms.limit_reached`, the audit
 * entry of the same name (the system as the actor) and a warning line in the
 * server's log. None names a number, a client or a code.
 */

import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { hourStartOf } from '@/domain/models/app/auth/phone-sign-in-service'
import {
  DEFAULT_AUTH_SMS_PER_HOUR,
  parseSovriumAuthSmsPerHour,
  SOVRIUM_AUTH_SMS_PER_HOUR_VAR,
} from '@/domain/models/process-env/sms-gateway'
import { appendAuditEntryToDb } from '@/infrastructure/audit-log/drizzle-store'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { eventPublisherOf } from './hook-event-publisher'
import type { AuthHookContext } from './auth-database-hooks'

/** The hour each auth instance last told of reaching the ceiling. */
const toldHours = new WeakMap<object, number>()

/** The ceiling the environment sets; a malformed one (refused at boot) reads as the default. */
const capOf = (env: Readonly<Record<string, string | undefined>>): number | undefined => {
  try {
    return parseSovriumAuthSmsPerHour(env)
  } catch {
    return DEFAULT_AUTH_SMS_PER_HOUR
  }
}

/** Tell of the ceiling reached at `now`, once per clock hour per auth instance. */
const reached = (hookContext: AuthHookContext | undefined, now: number): void => {
  if (hookContext === undefined) return
  const hour = hourStartOf(now)
  if (toldHours.get(hookContext) === hour) return
  toldHours.set(hookContext, hour)
  logWarning(
    `The hourly ceiling on sign-in texts (${SOVRIUM_AUTH_SMS_PER_HOUR_VAR}) was reached: sign-in by phone pauses until the hour turns`
  )
  eventPublisherOf(hookContext).publish({
    name: AUDIT_ACTIONS.AUTH_SMS_LIMIT_REACHED,
    outcome: 'failure',
    surface: 'auth',
  })
  const { database } = hookContext
  if (database === undefined) return
  void appendAuditEntryToDb(database, {
    id: crypto.randomUUID(),
    timestamp: new Date(now).toISOString(),
    action: AUDIT_ACTIONS.AUTH_SMS_LIMIT_REACHED,
    actor: { id: null, type: 'system', role: 'system' },
    resource: { type: 'auth.sms', id: 'sign-in-texts' },
    severity: 'warning',
    result: 'failure',
    transport: 'api',
  }).catch((error: unknown) => {
    // The ceiling holds whether or not the entry is written; the event went out.
    logError('Recording the reached hourly text limit failed', error)
  })
}

export const phoneSmsLimitNotice = { capOf, reached } as const
