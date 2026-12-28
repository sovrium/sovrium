/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who among a quorum's electorate can still answer, and the sweep that ends a
 * request which can no longer reach its count.
 *
 * The electorate is fixed when a request is raised (the accounts it resolved
 * then, banned ones left out), and `required` with it. An approver who can no
 * longer answer while it waits (her account banned or erased, or no longer an
 * approver the request names, a role she lost, or no longer in the organisation
 * the request belongs to) leaves the count the request
 * can reach; a vote she cast stays counted. The request is judged again on
 * every answer (`resolve-automation-approval.ts` passes {@link cannotAnswerOf}
 * to the vote) and by the timeout sweep (`expire-automation-approvals.ts`), so a
 * request requiring all, or a number, never waits forever on someone who
 * cannot answer: once it can no longer reach its count it is rejected, its
 * output saying `resolvedBy: quorum` with no `resolverId`.
 *
 * Where an approver answers from (network, allowed domains) is judged when she
 * answers, never here.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { getUserRoles } from '@/application/use-cases/tables/user-role'
import { isPersistedApprover } from '@/domain/models/app/automations/actions/approval/approver-validation'
import { answeringAmong } from './approval-electorate'
import type {
  AutomationApprovalDatabaseError,
  AutomationApprovalRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import type { App } from '@/domain/models/app'

/**
 * The approvers of `approval` who have not answered and can no longer answer:
 * an account banned or erased, or one the request no longer names (its role
 * lost, or the organisation the request belongs to left). Erased accounts
 * carry no id and are left out of the count already.
 */
export const cannotAnswerOf = (
  approval: Pick<AutomationApprovalRow, 'id' | 'approvers' | 'organizationId'>,
  app: App
): Effect.Effect<
  ReadonlySet<string>,
  AutomationApprovalDatabaseError | Effect.Error<ReturnType<typeof getUserRoles>>,
  AutomationApprovalRepository | AuthRepository
> =>
  Effect.gen(function* () {
    const voters = yield* (yield* AutomationApprovalRepository).listVoters(approval.id)
    const waiting = voters.flatMap((voter) =>
      voter.decision === null && voter.userId !== null ? [voter.userId] : []
    )
    if (waiting.length === 0) return new Set<string>()
    const roles = yield* getUserRoles(waiting, app)
    // One read for every waiting account's standing, not one per account.
    const active = yield* (yield* AuthRepository).activeUserIdsOf(waiting)
    const inside = yield* answeringAmong(app, approval.organizationId, roles)
    const gone = waiting.filter(
      (userId) =>
        !active.has(userId) ||
        !inside.has(userId) ||
        !isPersistedApprover(approval.approvers, { userId, role: roles.get(userId) ?? '' }, app)
    )
    return new Set(gone)
  }).pipe(Effect.withSpan('automations.approval-quorum-cannot-answer'))
