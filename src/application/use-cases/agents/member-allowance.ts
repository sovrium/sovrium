/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's token allowance for each member (`limits.perMember`): the
 * figure a member reads, the admission of her next turn, and the charge of
 * what a turn cost.
 *
 * The figure is read from `system.ai_member_usage` every time, never counted
 * in memory, so a restart and every server see the same one. A turn starts
 * only while the member's spending in the current UTC period is under her
 * allowance; the turn that takes her past it still finishes.
 */

import { DateTime, Effect } from 'effect'
import { AiMemberUsageRepository } from '@/application/ports/repositories/ai/ai-member-usage-repository'
import {
  allowancePeriodOf,
  allowanceWindowAt,
  heldRolesOf,
  memberAllowanceOf,
  memberAllowanceRefusal,
  type AllowancePeriod,
  type PerMemberAllowance,
} from '@/domain/models/app/agents/member-allowance-service'
import { logError } from '@/infrastructure/logging/logger'

/** One member on one agent that counts its members' tokens. */
export interface MemberOnAgent {
  readonly agentName: string
  readonly perMember: PerMemberAllowance
  /** The session's account: never an id the client sent. */
  readonly userId: string
}

/** The member's figures for the current period. */
export interface MemberAllowanceFigure {
  readonly period: AllowancePeriod
  readonly periodStart: Date
  readonly resetsAt: Date
  readonly tokensUsed: number
  readonly tokensAllowed: number
}

/** Whether the member's next turn may start; refused, with the sentence and the reset. */
export type MemberTurnAdmission =
  | { readonly admitted: true }
  | { readonly admitted: false; readonly message: string; readonly resetsAt: Date }

/** The current instant, from the Effect clock. */
const currentInstant = Effect.map(DateTime.now, DateTime.toDateUtc)

/**
 * The member's figures for the period now falls in: what she spent, read from
 * the table, and her allowance, the largest of the roles `roleColumn` holds.
 */
export const readMemberAllowance = Effect.fn('agents.member-allowance.read')(function* (
  member: MemberOnAgent & { readonly roleColumn: string }
) {
  const usage = yield* AiMemberUsageRepository
  const window = allowanceWindowAt(allowancePeriodOf(member.perMember), yield* currentInstant)
  const tokensUsed = yield* usage.spent({
    agent: member.agentName,
    userId: member.userId,
    periodStart: window.start,
  })
  const figure: MemberAllowanceFigure = {
    period: window.period,
    periodStart: window.start,
    resetsAt: window.resetsAt,
    tokensUsed,
    tokensAllowed: memberAllowanceOf(member.perMember, heldRolesOf(member.roleColumn)),
  }
  return figure
})

/**
 * Admit the member's next turn while she is under her allowance. A figure
 * that cannot be read fails the turn: an unreadable allowance never opens one.
 */
export const admitMemberTurn = (member: MemberOnAgent & { readonly roleColumn: string }) =>
  Effect.map(readMemberAllowance(member), (figure): MemberTurnAdmission =>
    figure.tokensUsed < figure.tokensAllowed
      ? { admitted: true }
      : {
          admitted: false,
          message: memberAllowanceRefusal(figure.period, member.agentName),
          resetsAt: figure.resetsAt,
        }
  ).pipe(Effect.withSpan('agents.member-allowance.admit'))

/**
 * Add what a model call cost to the member's figure for the current period,
 * in one statement.
 */
export const chargeMemberTurn = Effect.fn('agents.member-allowance.charge')(
  function* (member: MemberOnAgent & { readonly tokens: number }) {
    if (member.tokens <= 0) return
    const usage = yield* AiMemberUsageRepository
    const window = allowanceWindowAt(allowancePeriodOf(member.perMember), yield* currentInstant)
    yield* usage.add({
      agent: member.agentName,
      userId: member.userId,
      periodStart: window.start,
      tokens: member.tokens,
    })
  },
  (effect) =>
    effect.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          // The kind only: the cause carries the statement, which names the member.
          logError(
            '[agents] a member allowance charge was not written',
            new Error(
              cause.reasons
                .map((reason) => (reason._tag === 'Fail' ? reason.error._tag : reason._tag))
                .join(', ')
            )
          )
        )
      ),
      // effect-swallow: the answer the member already received stands; her next turn reads the figure without this charge.
      Effect.orElseSucceed(() => undefined)
    )
)

/**
 * The charge of each model call of a turn `member` started, on the usage store
 * the turn's services hold now; `undefined` when the turn counts nobody's
 * tokens.
 */
export const memberTurnChargeOf = Effect.fn('agents.member-allowance.turn-charge')(function* (
  member: MemberOnAgent | undefined
) {
  if (member === undefined) return undefined
  const usage = yield* AiMemberUsageRepository
  return (tokens: number): Effect.Effect<void> =>
    chargeMemberTurn({ ...member, tokens }).pipe(
      Effect.provideService(AiMemberUsageRepository, usage)
    )
})
