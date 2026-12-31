/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime } from 'effect'
import type { AgentLimits } from './limits'

/**
 * The rules of an agent's token allowance for each member
 * (`limits.perMember`): which allowance a member holds, which period a turn
 * falls in, what a turn the provider reported nothing for costs, and the
 * sentence a member past her allowance reads. Pure: the instant is passed in,
 * the figures are read and written elsewhere.
 */

/** An agent's allowance for each member, as declared. */
export type PerMemberAllowance = NonNullable<AgentLimits['perMember']>

/** The period an allowance covers. */
export type AllowancePeriod = 'day' | 'month'

/** The period a member's spending is counted in: its kind, its first instant and the next one's. */
export interface AllowanceWindow {
  readonly period: AllowancePeriod
  readonly start: Date
  readonly resetsAt: Date
}

/** The period an allowance covers: `month` unless it says `day`. */
export const allowancePeriodOf = (perMember: PerMemberAllowance): AllowancePeriod =>
  perMember.period ?? 'month'

/**
 * The allowance of a member holding `roles`: the largest allowance among the
 * roles the agent lists for her, or the agent's default when it lists none of
 * them.
 */
export const memberAllowanceOf = (
  perMember: PerMemberAllowance,
  roles: ReadonlyArray<string>
): number => {
  const listed = roles.flatMap((role) => {
    const allowance = perMember.roles?.[role]
    return allowance === undefined ? [] : [allowance]
  })
  return listed.length === 0 ? perMember.tokens : Math.max(...listed)
}

/**
 * The roles an account holds, from the role column: one name, or several
 * separated by commas. Blank entries are no role.
 */
export const heldRolesOf = (roleColumn: string): ReadonlyArray<string> =>
  roleColumn
    .split(',')
    .map((role) => role.trim())
    .filter((role) => role.length > 0)

/**
 * The UTC period `now` falls in: the day from midnight to midnight, or the
 * calendar month from its first day. Computed with `DateTime` in UTC, whatever
 * the operator's timezone.
 */
export const allowanceWindowAt = (
  period: AllowancePeriod,
  now: Readonly<Date>
): AllowanceWindow => {
  const at = DateTime.fromDateUnsafe(new Date(now.getTime()))
  const start = DateTime.startOf(at, period)
  const next = DateTime.add(start, period === 'day' ? { days: 1 } : { months: 1 })
  return { period, start: DateTime.toDateUtc(start), resetsAt: DateTime.toDateUtc(next) }
}

/**
 * What a turn costs when its provider reported no usage: one token per four
 * characters of the text sent and received, rounded up.
 */
export const estimatedTurnTokens = (sentCharacters: number, receivedCharacters: number): number =>
  Math.ceil((Math.max(0, sentCharacters) + Math.max(0, receivedCharacters)) / 4)

/** The sentence a member past her allowance on `agentName` reads. */
export const memberAllowanceRefusal = (period: AllowancePeriod, agentName: string): string =>
  `${period === 'day' ? 'Daily' : 'Monthly'} AI allowance reached for agent '${agentName}'`
