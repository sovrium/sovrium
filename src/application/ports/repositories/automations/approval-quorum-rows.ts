/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The quorum rows of `AutomationApprovalRepository`: where a request requiring
 * several approvals stands, what one answer did, its electorate, and the
 * answers a person gave, as the repository reads them.
 */

/** Where a request requiring a quorum stands: its answers so far and what it needs. */
export interface ApprovalQuorumTally {
  readonly approvals: number
  readonly rejections: number
  readonly required: number
}

/**
 * What one approver's answer to a request requiring a quorum did: counted
 * (deciding the request when it reached or lost the quorum), refused because
 * the request is no longer pending, because the account was not among those
 * the request reached when it was raised, or because it answered already.
 */
export type ApprovalVoteOutcome =
  | {
      readonly kind: 'closed'
      readonly status: string
      /** The answer this account gave before the request closed, if any. */
      readonly held?: 'approved' | 'rejected'
    }
  | { readonly kind: 'not-an-approver' }
  | { readonly kind: 'already-answered'; readonly held: 'approved' | 'rejected' }
  | {
      readonly kind: 'counted'
      readonly tally: ApprovalQuorumTally
      /** Set when this answer decided the request, which is then no longer pending. */
      readonly decided?: 'approved' | 'rejected'
    }

/** One answer a person gave to an approval request, for her account export. */
export interface ApprovalAnswerRow {
  readonly requestId: string
  readonly automation: string
  /** `approve`, `reject`, or the value of a custom option. */
  readonly answer: string
  readonly answeredAt: Date
}

/** One account of a quorum's electorate and its answer; `userId` is `null` once it is erased. */
export interface ApprovalVoter {
  readonly userId: string | null
  readonly decision: 'approved' | 'rejected' | null
}
