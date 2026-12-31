/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deciding an approval request from the link its email carried.
 *
 * The token is the recipient's whole proof: no session is read. It is checked
 * as an answer in the app is, plus its own rules, and every doubt answers as a
 * request that does not exist:
 *
 *   - a token that does not open (altered, forged, sealed for something else),
 *     a request it does not name, or a request no longer linked to a run;
 *   - a recipient who is no longer an approver of the request at the moment of
 *     the answer (the role gone, the account banned or removed);
 *   - a recipient the app's account rules hold, judged on the account as
 *     stored now: one who must still enrol in compulsory two-factor, or one
 *     whose role's network rules do not allow the client address on the `api`
 *     surface. The link answers for its recipient, whatever session the
 *     browser beside it holds, so the account gate does not judge this path;
 *     these two checks are its rules, applied to the recipient instead;
 *   - a token past its expiry for a request still open.
 *
 * A request already decided — by anyone, or by its deadline — answers with its
 * status, so a replayed or forwarded link resumes nothing a second time. A
 * decision is recorded as one made in the app: `resolvedBy: user`, the
 * recipient as the resolver. Opening the link only PREVIEWS it
 * ({@link previewApprovalByEmail}); only {@link decideApprovalByEmail} decides.
 */

import { Clock, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import {
  emailDomainAllowed,
  restrictsEmailDomains,
} from '@/domain/models/app/auth/allowed-email-domains-service'
import { networkAllows, networkRulesOf } from '@/domain/models/app/auth/network-access-service'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import { isPersistedApprover } from '@/domain/models/app/automations/actions/approval/approver-validation'
import { loadApprovalCaller } from './list-automation-approvals'
import { requestsAsTheirRunsRead } from './request-message'
import {
  resolveAutomationApproval,
  type ResolveApprovalError,
  type ResolveRequirements,
} from './resolve-automation-approval'
import { inReachOfRunFor } from './run/stored-run-reach'
import type { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import type { AutomationApprovalRow } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { ApprovalDecisionClaims } from '@/application/ports/services/email-link-tokens'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

/** Whether the recipient's address is inside `allowedEmailDomains` (always, without a list). */
const recipientDomainAllowed = (app: App, recipient: string) =>
  restrictsEmailDomains(app.auth)
    ? Effect.map(findUserEmailById(recipient), (email) => emailDomainAllowed(app.auth, email))
    : Effect.succeed(true)

/** What a link answers. */
export type EmailDecisionAnswer =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'decided'; readonly status: string }
  | { readonly kind: 'confirm'; readonly message: string; readonly decision: 'approve' | 'reject' }
  | { readonly kind: 'done'; readonly decision: 'approved' | 'rejected' | 'pending' }
  | { readonly kind: 'answered' }

const NOT_FOUND = { kind: 'not-found' } as const

/** A request a token names and its recipient may still answer, or why not. */
type Checked =
  | {
      readonly ok: true
      readonly claims: ApprovalDecisionClaims
      readonly approval: AutomationApprovalRow & { readonly runId: string }
    }
  | { readonly ok: false; readonly answer: EmailDecisionAnswer }

/**
 * Whether the app's account rules hold this recipient back from deciding here:
 * compulsory enrolment she has not completed, or network rules of her role
 * that do not allow `address` on the `api` surface (the link's path).
 */
const isHeldBack = (
  app: App,
  account: { readonly role: string | null; readonly twoFactorEnabled: boolean | null },
  address: string
): boolean =>
  mustEnrol(app.auth, account) ||
  !networkAllows(networkRulesOf(app.auth), account.role, 'api', address)

/**
 * Whether the token's recipient may still answer the request, judged on her
 * account as stored now: active, not held back by the app's account rules,
 * inside `allowedEmailDomains` (an account outside it holds no credential,
 * this link included), and still an approver the request names. Judged before the request's status,
 * so a held approver learns nothing, not even that the request is decided.
 */
const recipientMayAnswer = (
  recipient: string,
  approvers: AutomationApprovalRow['approvers'],
  app: App,
  address: string
) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    if (!(yield* auth.isActiveUser(recipient))) return false
    const standing = yield* auth.findUserRole(recipient)
    if (standing === undefined || isHeldBack(app, standing, address)) return false
    if (!(yield* recipientDomainAllowed(app, recipient))) return false
    return isPersistedApprover(approvers, yield* loadApprovalCaller(recipient, app), app)
  })

/** Open the token, find its request, and judge its recipient as the app would judge an answer. */
const checkToken = (token: string, app: App, address: string) =>
  Effect.gen(function* () {
    const claims = (yield* EmailLinkTokens).openApprovalDecision(token)
    if (claims === undefined) return { ok: false, answer: NOT_FOUND } satisfies Checked
    const approval = yield* (yield* AutomationApprovalRepository).findById(claims.request)
    if (approval === undefined || approval.runId === null) {
      return { ok: false, answer: NOT_FOUND } satisfies Checked
    }
    // Hers to answer only where the run is: a request of another organisation is none.
    const answerable = yield* (yield* AutomationApprovalRepository)
      .findAnswerable(approval.id)
      .pipe(inReachOfRunFor(app, approval.runId, claims.recipient))
    if (answerable === undefined) return { ok: false, answer: NOT_FOUND } satisfies Checked
    if (!(yield* recipientMayAnswer(claims.recipient, approval.approvers, app, address))) {
      return { ok: false, answer: NOT_FOUND } satisfies Checked
    }
    const now = yield* Clock.currentTimeMillis
    const deadlinePassed = approval.expiresAt !== null && approval.expiresAt.getTime() <= now
    // An expired link to a request still open is a link that no longer exists;
    // once decided (by anyone, or by its deadline) it answers with the status.
    if (claims.expiresAt < now && approval.status === 'pending' && !deadlinePassed) {
      return { ok: false, answer: NOT_FOUND } satisfies Checked
    }
    return { ok: true, claims, approval: { ...approval, runId: approval.runId } } satisfies Checked
  })

/** What opening a link shows: the request to confirm, its status once decided, or nothing. */
export const previewApprovalByEmail = (
  token: string,
  app: App,
  address: string
): Effect.Effect<
  EmailDecisionAnswer,
  ResolveApprovalError | AuthDatabaseError,
  | AuthRepository
  | AutomationApprovalRepository
  | AutomationRunRepository
  | EmailLinkTokens
  | OrganizationRepository
  | RunHistoryJudge
> =>
  Effect.gen(function* () {
    const checked: Checked = yield* checkToken(token, app, address)
    if (!checked.ok) return checked.answer
    const { approval, claims } = checked
    if (approval.status !== 'pending') return { kind: 'decided', status: approval.status } as const
    const [asked = approval] = yield* requestsAsTheirRunsRead(app, [approval])
    return { kind: 'confirm', message: asked.message ?? '', decision: claims.decision } as const
  }).pipe(Effect.withSpan('automations.preview-approval-by-email'))

/** Decide the request a link names, as its recipient (see the module header). */
export const decideApprovalByEmail = (
  token: string,
  app: App,
  address: string
): Effect.Effect<
  EmailDecisionAnswer,
  ResolveApprovalError | AuthDatabaseError,
  ResolveRequirements | AuthRepository | EmailLinkTokens
> =>
  Effect.gen(function* () {
    const checked: Checked = yield* checkToken(token, app, address)
    if (!checked.ok) return checked.answer
    const { approval, claims } = checked
    const resolved = yield* Effect.result(
      resolveAutomationApproval({
        runId: approval.runId,
        approvalId: approval.id,
        decision: claims.decision,
        app,
        caller: yield* loadApprovalCaller(claims.recipient, app),
      }).pipe(inReachOfRunFor(app, approval.runId, claims.recipient))
    )
    if (resolved._tag === 'Success')
      return { kind: 'done', decision: resolved.success.decision } as const
    const { failure } = resolved
    if (failure._tag === 'ApprovalAlreadyResolved') {
      return { kind: 'decided', status: failure.status } as const
    }
    if (failure._tag === 'ApprovalAlreadyAnswered') return { kind: 'answered' } as const
    if (
      failure._tag === 'ApprovalNotFound' ||
      failure._tag === 'ApprovalRunMismatch' ||
      failure._tag === 'AutomationRunNotFound' ||
      failure._tag === 'AutomationNotFound'
    ) {
      return NOT_FOUND
    }
    return yield* Effect.fail(failure)
  }).pipe(Effect.withSpan('automations.decide-approval-by-email'))
