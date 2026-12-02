/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The chat routes' side of an agent's allowance for each member
 * (`limits.perMember`): the gate a turn passes once the session is resolved
 * and before the provider is called, and the charge each model call of the
 * turn makes once it answered.
 *
 * The member is always the session's account: no user id, role or token
 * count a client sends is ever read. An agent without `perMember`, and a turn
 * no signed-in person started, pass the gate and charge nothing.
 */

import { Effect } from 'effect'
import { AiMemberUsageRepository } from '@/application/ports/repositories/ai/ai-member-usage-repository'
import {
  admitMemberTurn,
  chargeMemberTurn,
  type MemberOnAgent,
} from '@/application/use-cases/agents/member-allowance'
import { getUserRoleColumn } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { findDeclaredAgent } from './agent-chat'
import type { AdminRoleResolvable, App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { Context } from 'hono'

/** The member a turn with `agent` counts against, when the agent counts its members' tokens. */
export const countedMember = (
  agent: Agent | undefined,
  userId: string | undefined
): MemberOnAgent | undefined => {
  const perMember = agent?.limits?.perMember
  return agent === undefined || perMember === undefined || userId === undefined
    ? undefined
    : { agentName: agent.name, perMember, userId }
}

/**
 * The `429` a member past her allowance on `agentName` is answered, before the
 * provider is called, or `undefined` when her turn may start.
 */
export const memberAllowanceRefusal = (c: Context, app: App, agentName: string) =>
  agentAllowanceRefusal(c, app, findDeclaredAgent(app, agentName))

/**
 * As {@link memberAllowanceRefusal}, for an agent already resolved: the gate a
 * member starting the agent by hand (its schedule trigger, its execute route)
 * passes before the provider is called.
 */
export const agentAllowanceRefusal = (
  c: Context,
  app: AdminRoleResolvable,
  agent: Agent | undefined
) =>
  Effect.gen(function* () {
    const member = countedMember(agent, getSessionContext(c)?.userId)
    if (member === undefined) return undefined
    const roleColumn = yield* getUserRoleColumn(member.userId, app)
    const admission = yield* admitMemberTurn({ ...member, roleColumn })
    if (admission.admitted) return undefined
    return c.json(
      {
        ...errorBody({ error: admission.message, code: ApiErrorCode.MEMBER_AI_LIMIT }),
        resetsAt: admission.resetsAt.toISOString(),
      },
      429
    )
  })

/**
 * The charge of each model call of a turn the session's member started with
 * `agent`, on the usage store the turn's services hold; `undefined` when the
 * agent counts nobody's tokens or nobody is signed in.
 */
export const memberTurnCharge = (agent: Agent | undefined, userId: string | undefined) =>
  Effect.gen(function* () {
    const member = countedMember(agent, userId)
    if (member === undefined) return undefined
    const usage = yield* AiMemberUsageRepository
    return (tokens: number): Effect.Effect<void> =>
      chargeMemberTurn({ ...member, tokens }).pipe(
        Effect.provideService(AiMemberUsageRepository, usage)
      )
  })
