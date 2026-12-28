/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resolve a paused automation-step approval.
 *
 * A `waiting-approval` run is resumed (approve) or terminated (reject) via the
 * run-scoped endpoint
 * `POST /api/automations/runs/:runId/approvals/:approvalId/{approve,reject}`.
 *
 * RESUME mechanism (reuses the battle-tested replay skip machinery):
 *   - Load the pending approval row → verify it links to `runId` and is
 *     still `pending` (a second resolution is a no-op).
 *   - Load the paused run → resolve its automation definition + persisted
 *     `triggerData`.
 *   - APPROVE: mark the row `approved`, then re-run the automation skipping
 *     every action at index ≤ the approval's `stepIndex` (the approval action
 *     itself and everything before it already ran). The skipped actions are
 *     recorded as `'skipped'` (side-effects fire ONCE), and only the
 *     downstream actions execute — resuming the gated flow.
 *   - REJECT: mark the row `rejected` and finalise the paused run as
 *     terminal WITHOUT re-running; the downstream actions never execute.
 *
 * WHO MAY RESOLVE: only an approver the request names. The caller is
 * checked right after the row is found and BEFORE its status, and a caller
 * the request does not name fails with `ApprovalNotFound` — so a stranger gets
 * the same answer an unknown id gets, and cannot learn from a 409 that a closed
 * request exists. A missing caller (no session) is refused the same way; the
 * route answers 401 before it ever gets here.
 *
 * REPEATED: an approver of a request requiring a quorum who repeats the vote
 * she cast is answered the request's current status, even once that vote (or
 * a later one) closed it; a different answer is refused (409).
 *
 * TIMEOUT: a request whose `expiresAt` has passed belongs to its
 * `onTimeout` (`approve` / `reject`), not to whoever answers next. A person who
 * answers late first applies the timeout's outcome — exactly as the sweep in
 * `expire-automation-approvals.ts` would — and is then refused with that
 * outcome as `ApprovalAlreadyResolved` (409). The DEADLINE decides, never the
 * tick of the sweep. `escalate`, or no `onTimeout`, leaves the request open.
 *
 * OUTPUT: the approval step reads `{ decision, resolvedBy, resolverId? }` —
 * `resolvedBy` is `user`, `timeout` or `quorum` (a request requiring several
 * approvals that can no longer reach its count), `resolverId` the account
 * whose answer decided.
 * It is written into the paused run's step row AND seeded into a resumed run.
 *
 * Re-running the tail with `skipActionNames` reuses the existing engine path. A
 * browser step that asked before its click settles in its own row instead
 * (`browser-confirmation-resume.ts`); its deadline always rejects.
 */

import { Clock, Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  isPersistedApprover,
  type ApprovalCaller,
} from '@/domain/models/app/automations/actions/approval/approver-validation'
import { answerQuorum } from './answer-approval-quorum'
import { loadApprovalRunTarget } from './approval-run-target'
import { approvalStepOf } from './approval-step-lookup'
import { isBrowserConfirmation, settleBrowserConfirmation } from './browser-confirmation-resume'
import { resolveHeldBurst } from './held-burst-approval'
import { recordDecision, resumeApproval } from './resume-approval'
import { dropEndedTargetHistory } from './run/run-history-drop'
import { removingReplacedFiles } from './run/run-replaced-files'
import { reachStoredRunWrote } from './run/stored-run-reach'
import type { ActionHandler, ActionKey } from './action-handlers'
import type { ApprovalRunTarget, ApprovalRunTargetError } from './approval-run-target'
import type {
  ExecuteAutomationRunRequirements,
  RunAutomationError,
  RunAutomationResult,
} from './run-automation'
import type { AutomationApprovalDatabaseError } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * Error tags surfaced by the approval-resolution flow. Mapped to HTTP
 * responses by the route handler.
 *
 * The two repository failures are members in their own right, NOT folded into
 * `ApprovalNotFound` / `AutomationRunNotFound`. A `mapError(() => NotFound)`
 * over a repository call answers "no such approval" when the truth is "the
 * store did not answer" — a 404 for a row the caller can see, and a
 * non-alerting one for the operator. Absence is decided HERE, from an
 * `undefined` row; a failure stays a failure and reaches the route as a 5xx.
 */
export type ResolveApprovalError =
  | { readonly _tag: 'ApprovalNotFound'; readonly approvalId: string }
  | { readonly _tag: 'ApprovalRunMismatch'; readonly approvalId: string; readonly runId: string }
  | {
      readonly _tag: 'ApprovalAlreadyResolved'
      readonly approvalId: string
      readonly status: string
    }
  /** The approver already answered this request requiring a quorum: one answer each. */
  | { readonly _tag: 'ApprovalAlreadyAnswered'; readonly approvalId: string }
  | ApprovalRunTargetError
  | AutomationApprovalDatabaseError
  | RunAutomationError

/**
 * Result of resolving an approval: `result` is the resumed run on approve,
 * absent on reject; `pending` when an answer to a request requiring a quorum
 * was counted without deciding it.
 */
export interface ResolveApprovalResult {
  readonly decision: 'approved' | 'rejected' | 'pending'
  readonly runId: string
  readonly approvalId: string
  readonly result?: RunAutomationResult
}

export interface ResolveApprovalOptions {
  readonly runId: string
  readonly approvalId: string
  readonly decision: 'approve' | 'reject'
  readonly app: App
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  /**
   * The signed-in person resolving the request. `undefined` resolves nothing:
   * the request is answered as not found.
   */
  readonly caller: ApprovalCaller | undefined
}

export type ResolveRequirements =
  AutomationApprovalRepository | AutomationRunRepository | ExecuteAutomationRunRequirements

/** An approval request, located and checked against its caller and run. */
type CheckedApproval = {
  readonly stepIndex: number
  readonly status: string
  readonly expiresAt: Date | null
  /** The approvals a quorum needs; `null` or absent when the first answer decides. */
  readonly requiredApprovals?: number | null
  /** The persisted `approvers`: who may still answer. */
  readonly approvers: unknown
  /** The customer organisation its run works in, `null` for none. */
  readonly organizationId?: string | null
}

/**
 * Load the approval row, validating the caller, the link to `runId`, and that
 * the row is still pending. Checked in that order — see the module docstring.
 * A closed request requiring a quorum answers `repeated` (its status) to the
 * approver repeating the vote she cast.
 */
const loadCheckedApproval = (input: {
  readonly runId: string
  readonly approvalId: string
  readonly app: App
  readonly caller: ApprovalCaller | undefined
  readonly decision: 'approved' | 'rejected'
}): Effect.Effect<
  { readonly approval: CheckedApproval } | { readonly repeated: 'approved' | 'rejected' },
  ResolveApprovalError,
  AutomationApprovalRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { runId, approvalId, app, caller } = input
    const approvalRepo = yield* AutomationApprovalRepository
    // No `mapError` here: a read that FAILED is not a read that found nothing.
    // Absence is the `undefined` below, and only that becomes `ApprovalNotFound`.
    const approval = yield* approvalRepo.findAnswerable(approvalId)
    if (approval === undefined) {
      return yield* Effect.fail({ _tag: 'ApprovalNotFound' as const, approvalId })
    }
    // BEFORE the run link and the status: a caller the request does not name
    // must get exactly what an unknown id gets, never a 409 that confirms it.
    if (caller === undefined || !isPersistedApprover(approval.approvers, caller, app)) {
      return yield* Effect.fail({ _tag: 'ApprovalNotFound' as const, approvalId })
    }
    if (approval.runId !== runId) {
      return yield* Effect.fail({ _tag: 'ApprovalRunMismatch' as const, approvalId, runId })
    }
    if (approval.status !== 'pending') {
      const repeated = yield* repeatedOnClosed(approval, input)
      if (repeated !== undefined) return { repeated }
      return yield* Effect.fail({
        _tag: 'ApprovalAlreadyResolved' as const,
        approvalId,
        status: approval.status,
      })
    }
    return { approval }
  })

/**
 * The closed status of a request requiring a quorum when the caller repeats
 * the vote she cast on it (the vote that decided it, double-clicked), else
 * `undefined`: a different answer, or none, stays refused.
 */
const repeatedOnClosed = (
  approval: CheckedApproval,
  input: {
    readonly approvalId: string
    readonly caller: ApprovalCaller | undefined
    readonly decision: 'approved' | 'rejected'
  }
): Effect.Effect<
  'approved' | 'rejected' | undefined,
  AutomationApprovalDatabaseError,
  AutomationApprovalRepository
> =>
  Effect.gen(function* () {
    const { status } = approval
    if (approval.requiredApprovals === null || approval.requiredApprovals === undefined)
      return undefined
    if (input.caller === undefined || (status !== 'approved' && status !== 'rejected'))
      return undefined
    const { userId } = input.caller
    const voters = yield* (yield* AutomationApprovalRepository).listVoters(input.approvalId)
    const held = voters.find((voter) => voter.userId === userId)?.decision
    return held === input.decision ? status : undefined
  })

/**
 * Who resolved a request: a person (their account id, when known), or the
 * request's own timeout.
 */
export type ApprovalResolver =
  | { readonly by: 'user'; readonly userId: string | undefined }
  | { readonly by: 'timeout' }
  /** A quorum that can no longer reach its count: no approver decided it. */
  | { readonly by: 'quorum' }

/**
 * Claim the still-pending request for `status`. The write is conditional on
 * `pending`, so when two callers resolve the same request at once only one
 * claims it; the other is refused with the status the winner recorded, and
 * the run resumes (or terminates) exactly once. A person's claim stamps their
 * account on the row; a timeout's stamps nobody.
 */
const claimPendingApproval = (
  approvalId: string,
  status: 'approved' | 'rejected',
  resolver: ApprovalResolver
): Effect.Effect<void, ResolveApprovalError, AutomationApprovalRepository> =>
  Effect.gen(function* () {
    const approvalRepo = yield* AutomationApprovalRepository
    const claimed = yield* approvalRepo.resolvePending({
      id: approvalId,
      status,
      ...(resolver.by === 'user' && resolver.userId !== undefined
        ? { approvedById: resolver.userId }
        : {}),
    })
    if (claimed !== undefined) return
    const current = yield* approvalRepo.findById(approvalId)
    return yield* Effect.fail({
      _tag: 'ApprovalAlreadyResolved' as const,
      approvalId,
      status: current?.status ?? status,
    })
  })

/**
 * The outcome a request's timeout imposes at `nowMs`: `approved` / `rejected`
 * once its deadline has passed under `onTimeout: approve` / `reject`, and
 * `undefined` while it is still open — before the deadline, with no deadline,
 * or under `escalate` / no `onTimeout`, which never close a request.
 */
export const timeoutOutcomeOf = (
  target: ApprovalRunTarget,
  nowMs: number
): 'approved' | 'rejected' | undefined => {
  if (target.expiresAt === null || target.expiresAt.getTime() > nowMs) return undefined
  const { onTimeout } = approvalStepOf(target)
  if (onTimeout === 'approve') return 'approved'
  if (onTimeout === 'reject' || isBrowserConfirmation(target)) return 'rejected'
  return undefined
}

/** The approval step's output once the request is resolved. */
const decisionOutput = (
  decision: 'approved' | 'rejected',
  resolver: ApprovalResolver
): Readonly<Record<string, unknown>> => ({
  decision,
  resolvedBy: resolver.by,
  ...(resolver.by === 'user' && resolver.userId !== undefined
    ? { resolverId: resolver.userId }
    : {}),
})

export interface ApplyApprovalOutcomeInput {
  readonly runId: string
  readonly approvalId: string
  readonly target: ApprovalRunTarget
  readonly decision: 'approved' | 'rejected'
  readonly resolver: ApprovalResolver
  readonly app: App
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  /** The request already moved out of `pending` (the answer that decided a quorum did it). */
  readonly claimed?: true
}

/**
 * Resolve a pending request as `decision`, by `resolver`: claim the row, write
 * the outcome into the paused run's approval step, then either end the run
 * (a rejection under `onReject: stop`) or resume it past the approval. Shared
 * by a person's answer and the timeout sweep, so both resolve identically.
 */
export const applyApprovalOutcome = (
  input: ApplyApprovalOutcomeInput
): Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements> =>
  Effect.gen(function* () {
    const { runId, approvalId, target, decision, resolver } = input
    const approvalStep = approvalStepOf(target)
    if (input.claimed !== true) yield* claimPendingApproval(approvalId, decision, resolver)
    if (isBrowserConfirmation(target))
      return yield* settleBrowserConfirmation({ ...input, decision })
    // The paused run's log reads what was decided and by whom, whether or not
    // the run goes on — a rejected run is never re-run, so this is its only record;
    // a quorum's count rides with it, whoever decided (an answer or the timeout).
    const tally = yield* (yield* AutomationApprovalRepository).tallyVotes(approvalId)
    const output = { ...decisionOutput(decision, resolver), ...tally }
    const runRepo = yield* AutomationRunRepository

    if (decision === 'rejected' && approvalStep.onReject !== 'continue') {
      yield* recordDecision(target, runId, output)
      // Terminate: the row is rejected; mark the paused run rejected. No
      // re-run — the downstream actions never execute. Its writes stay: what it
      // kept to undo them goes with its end, in one write.
      yield* removingReplacedFiles(
        {
          ...{ app: input.app, runId, store: runRepo },
          wrote: reachStoredRunWrote(input.app, runId, target.automation.name),
        },
        runRepo.updateStatus({ id: runId, status: 'rejected', forgetWrites: {} })
      )
      yield* dropEndedTargetHistory(target, 'rejected', runId)
      return { decision, runId, approvalId } as const
    }

    // Approve (or reject under `onReject: continue`): the run goes on past the step.
    return yield* resumeApproval(input, approvalStep.name, output)
  }).pipe(Effect.withSpan('automations.apply-approval-outcome'))

/**
 * Resolve a paused approval. On approve the run resumes (downstream actions
 * execute); on reject the paused run is finalised terminal and nothing else
 * runs. A request already past its timeout is resolved by that timeout first,
 * and the late answer is refused. See module docstring for the full contract.
 */
export const resolveAutomationApproval = (
  options: ResolveApprovalOptions
): Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements> =>
  Effect.gen(function* () {
    const { runId, approvalId, decision, app, caller } = options
    const decided = decision === 'reject' ? 'rejected' : 'approved'
    const checked = yield* loadCheckedApproval({
      ...{ runId, approvalId, app, caller },
      decision: decided,
    })
    if ('repeated' in checked) return { decision: checked.repeated, runId, approvalId } as const
    const { approval } = checked
    // A burst's request on its first held run releases or discards the burst.
    const burst = yield* resolveHeldBurst({ runId, approvalId, decision: decided, app, caller })
    if (burst !== undefined) return burst
    const target = yield* loadApprovalRunTarget({ runId, approval, app })
    const shared = {
      runId,
      approvalId,
      target,
      app,
      ...(options.handlers === undefined ? {} : { handlers: options.handlers }),
    }

    // The deadline decides, not the sweep's tick: a late answer applies the timeout, then is refused.
    const timedOut = timeoutOutcomeOf(target, yield* Clock.currentTimeMillis)
    if (timedOut !== undefined) {
      yield* applyApprovalOutcome({ ...shared, decision: timedOut, resolver: { by: 'timeout' } })
      return yield* Effect.fail({
        _tag: 'ApprovalAlreadyResolved' as const,
        approvalId,
        status: timedOut,
      })
    }

    if (approval.requiredApprovals !== null && approval.requiredApprovals !== undefined) {
      return yield* answerQuorum(
        { ...shared, decision: decided },
        { caller, request: approval, applyOutcome: applyApprovalOutcome }
      )
    }
    return yield* applyApprovalOutcome({
      ...shared,
      decision: decided,
      resolver: { by: 'user', userId: caller?.userId },
    })
  }).pipe(Effect.withSpan('automations.resolve-automation-approval'))
