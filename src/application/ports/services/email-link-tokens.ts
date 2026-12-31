/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/** What an unsubscribe link names: the recipient, the category left, the message it came in. */
export interface UnsubscribeClaims {
  readonly address: string
  readonly category: string
  /** The message reference (`system.email_messages.id`). */
  readonly ref: string
}

/**
 * What an approval email's decision link names: the request, the account it
 * was sent to, the one decision it makes, and when it stops working (epoch
 * milliseconds: the request's deadline, else 72 hours after it was sent).
 */
export interface ApprovalDecisionClaims {
  readonly request: string
  readonly recipient: string
  readonly decision: 'approve' | 'reject'
  readonly expiresAt: number
}

/**
 * What an access request's decision link names: the request, the approver it
 * was sent to, the one decision it makes, and when it stops working (epoch
 * milliseconds: when the request expires).
 */
export interface AccessRequestDecisionClaims {
  readonly request: string
  readonly recipient: string
  readonly decision: 'approve' | 'decline'
  readonly expiresAt: number
}

/**
 * The tokens a bulk message's links carry, sealed by the server with a key
 * derived from the instance's root secret. An unsubscribe token names the
 * recipient (encrypted, never in clear text), the category and the message,
 * and expires after 90 days; an open token names the message only. A token
 * that was altered, forged or has expired opens to `undefined`.
 */
export class EmailLinkTokens extends Context.Service<
  EmailLinkTokens,
  {
    readonly sealUnsubscribe: (claims: UnsubscribeClaims) => string
    readonly openUnsubscribe: (token: string) => UnsubscribeClaims | undefined
    readonly sealOpen: (ref: string) => string
    readonly openOpen: (token: string) => string | undefined
    /**
     * An approval email's Approve or Reject link: sealed under its own key, so
     * no other token opens as one. Opening answers the claims, an expired
     * token's included — the caller decides what an expiry answers — or
     * `undefined` for a token altered, forged or sealed with another key.
     */
    readonly sealApprovalDecision: (claims: ApprovalDecisionClaims) => string
    readonly openApprovalDecision: (token: string) => ApprovalDecisionClaims | undefined
    /**
     * An access request's Approve or Decline link: sealed under its own key,
     * so neither an approval link nor any other token opens as one. Opening
     * answers the claims, an expired token's included, or `undefined`.
     */
    readonly sealAccessRequestDecision: (claims: AccessRequestDecisionClaims) => string
    readonly openAccessRequestDecision: (token: string) => AccessRequestDecisionClaims | undefined
  }
>()('EmailLinkTokens') {}
