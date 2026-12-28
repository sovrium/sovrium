/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AutomationApprovalDatabaseError,
  AutomationApprovalRepository,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import {
  releasesAnyApproval,
  type ApprovalCaller,
} from '@/domain/models/app/automations/actions/approval/approver-validation'
import { cannotAnswerOf } from './approval-quorum-judgement'
import type {
  ApplyApprovalOutcomeInput,
  ApprovalResolver,
  ResolveApprovalError,
  ResolveApprovalResult,
  ResolveRequirements,
} from './resolve-automation-approval'
import type {
  ApprovalVoteOutcome,
  AutomationApprovalRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'

/** How a decided request is applied: `applyApprovalOutcome` of `resolve-automation-approval.ts`. */
type ApplyOutcome = (
  input: ApplyApprovalOutcomeInput
) => Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements>

/**
 * Count one approver's answer to a request requiring a quorum. Every road an
 * answer arrives by (the run-scoped endpoint, an email link) reaches it
 * through {@link resolveAutomationApproval}, so all are counted alike: once
 * per account among those the request resolved when it was raised (an account
 * outside them gets what an unknown id gets), except an admin outside them,
 * whose answer releases the whole request as it does any request. Repeating
 * the answer she gave is answered the request's current status and counted
 * once, after the request closed too (`resolve-automation-approval.ts` reads
 * her vote before refusing a closed request); changing it is refused (409).
 * The answer is counted with the approvers who can no longer answer left out
 * of the count the request can reach (`approval-quorum-judgement.ts`); the
 * answer that reaches the quorum, or leaves too few to reach it, decided the
 * request in the same transaction, and resumes or ends the run once.
 */
export const answerQuorum = (
  input: Omit<ApplyApprovalOutcomeInput, 'resolver' | 'claimed'>,
  answering: {
    readonly caller: ApprovalCaller | undefined
    /** The request as persisted: who may still answer it. */
    readonly request: Pick<AutomationApprovalRow, 'approvers' | 'organizationId'>
    /** `applyApprovalOutcome`, handed in so the two modules do not import each other. */
    readonly applyOutcome: ApplyOutcome
  }
): Effect.Effect<
  ResolveApprovalResult,
  ResolveApprovalError,
  ResolveRequirements | Effect.Services<ReturnType<typeof cannotAnswerOf>>
> =>
  Effect.gen(function* () {
    const { runId, approvalId, decision, app } = input
    const { caller, request, applyOutcome } = answering
    const userId = caller?.userId
    if (userId === undefined)
      return yield* Effect.fail({ _tag: 'ApprovalNotFound' as const, approvalId })
    const repo = yield* AutomationApprovalRepository
    const cannotAnswer = yield* cannotAnswerOf({ ...request, id: approvalId }, app).pipe(
      Effect.mapError((cause) => new AutomationApprovalDatabaseError({ cause }))
    )
    const vote = yield* repo.castVote({ requestId: approvalId, userId, decision, cannotAnswer })
    const repeated = repeatedAnswerOf(vote, decision)
    if (repeated !== undefined) return { decision: repeated, runId, approvalId } as const
    if (vote.kind !== 'counted') return yield* uncountedVote(input, vote, { caller, applyOutcome })
    if (vote.decided === undefined) return { decision: 'pending', runId, approvalId } as const
    // The answer decided it when it is the decision; else the quorum was lost around it.
    const resolver: ApprovalResolver =
      vote.decided === decision ? { by: 'user', userId } : { by: 'quorum' }
    return yield* applyOutcome({
      ...input,
      decision: vote.decided,
      resolver,
      claimed: true,
    })
  }).pipe(Effect.withSpan('automations.answer-approval-quorum'))

/**
 * An answer that was not counted: refused because the request is closed (409),
 * because the account answered already with another answer (409), or because
 * it is not an approver (what an unknown id gets), unless it is an admin
 * (`releasesAnyApproval`), whose answer releases the whole request.
 */
const uncountedVote = (
  input: Omit<ApplyApprovalOutcomeInput, 'resolver' | 'claimed'>,
  vote: Exclude<ApprovalVoteOutcome, { readonly kind: 'counted' }>,
  answering: { readonly caller: ApprovalCaller | undefined; readonly applyOutcome: ApplyOutcome }
): Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements> => {
  const { approvalId, app } = input
  const { caller, applyOutcome } = answering
  if (vote.kind === 'closed') {
    return Effect.fail({
      _tag: 'ApprovalAlreadyResolved' as const,
      approvalId,
      status: vote.status,
    })
  }
  if (vote.kind === 'already-answered') {
    return Effect.fail({ _tag: 'ApprovalAlreadyAnswered' as const, approvalId })
  }
  // An admin's release decides the whole request, as for any request.
  if (caller !== undefined && releasesAnyApproval(caller, app)) {
    return applyOutcome({ ...input, resolver: { by: 'user', userId: caller.userId } })
  }
  return Effect.fail({ _tag: 'ApprovalNotFound' as const, approvalId })
}

/**
 * The request's current status when the vote repeats the answer this account
 * already gave, else `undefined`: a double click or a retried request is not
 * a conflict.
 */
const repeatedAnswerOf = (
  vote: ApprovalVoteOutcome,
  decision: 'approved' | 'rejected'
): 'approved' | 'rejected' | 'pending' | undefined => {
  if (vote.kind === 'already-answered') return vote.held === decision ? 'pending' : undefined
  if (vote.kind !== 'closed' || vote.held !== decision) return undefined
  return vote.status === 'approved' || vote.status === 'rejected' ? vote.status : undefined
}
