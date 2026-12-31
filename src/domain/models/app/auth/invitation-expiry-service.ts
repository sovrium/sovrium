/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/domain/kernel/time/durations'
import { parseDuration } from '@/domain/kernel/time/parse-duration'
import type { Auth } from './auth'

/**
 * Default lifetime of an invitation: 72 hours.
 *
 * Production B2B onboarding: customers may not check their email
 * immediately, so a generous default keeps the experience friendly. Apps
 * that need shorter lifetimes set `auth.invitationTokenExpiry`.
 */
const DEFAULT_EXPIRY_MS = 72 * HOUR_MS

/**
 * How long an invitation lasts (in milliseconds), from the auth config: one to
 * the app, and one to a customer organisation.
 *
 * Accepts either a duration string (`'72h'`, `'7d'`, ...) or a number of
 * milliseconds. Falls back to 72h on missing or malformed input — invalid
 * values were already filtered out by the AppSchema validator at startup,
 * so this is purely defensive.
 */
export const resolveInvitationExpiryMs = (
  authConfig?: Pick<Auth, 'invitationTokenExpiry'>
): number => {
  const raw = authConfig?.invitationTokenExpiry
  if (raw === undefined) return DEFAULT_EXPIRY_MS
  if (typeof raw === 'number') return raw
  const parsed = parseDuration(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_EXPIRY_MS
}

/** How long a link works, as a person says it: a whole number of one unit. */
interface InvitationLifetime {
  readonly count: number
  readonly unit: 'day' | 'hour' | 'minute'
}

/**
 * A lifetime in the largest unit that says it well: days from two of them on,
 * hours from one, minutes below. Rounded down, so nobody is told a link works
 * longer than it does.
 */
export const invitationLifetime = (milliseconds: number): InvitationLifetime => {
  if (milliseconds >= 2 * DAY_MS) return { count: Math.floor(milliseconds / DAY_MS), unit: 'day' }
  if (milliseconds >= HOUR_MS) return { count: Math.floor(milliseconds / HOUR_MS), unit: 'hour' }
  return { count: Math.max(1, Math.floor(milliseconds / MINUTE_MS)), unit: 'minute' }
}
