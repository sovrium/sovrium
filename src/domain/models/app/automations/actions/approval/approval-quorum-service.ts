/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The quorum of an approval request (`require` on `approval/request`).
 *
 * `any`, the default, lets the first answer decide, as every request did
 * before `require`. `all`, `majority` (more than half) or a whole number from
 * 1 to 50 count each approver's answer once, among the accounts the request
 * reached when it was raised (its electorate, at most 50). The request is
 * approved once enough approve, and rejected once fewer approvers are left who
 * could approve than are required: with `all`, the first rejection. Pure.
 */

/** The most approvals a numeric `require` may ask for. */
export const MAX_REQUIRED_APPROVALS = 50

/** The approvals a request needs, or why it cannot be raised; `undefined` under `any`. */
export type RequiredApprovals =
  { readonly ok: true; readonly required: number } | { readonly ok: false; readonly reason: string }

const isWholeInRange = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_REQUIRED_APPROVALS

/** The approvals `raw` asks of `electorate` accounts, or `undefined` for a value the step does not take. */
const countOf = (raw: unknown, electorate: number): number | undefined => {
  if (raw === 'all') return electorate
  if (raw === 'majority') return Math.floor(electorate / 2) + 1
  return isWholeInRange(raw) ? raw : undefined
}

/**
 * How many approvals decide a request whose `require` is `raw` and whose
 * electorate holds `electorate` accounts: `undefined` under `any` (or no
 * `require`), else the count, or why the request cannot be raised (a
 * `require` above the electorate, an electorate of none, a value the step
 * does not take). A script's `context.actions` call reaches the step
 * undecoded, so the value is checked here as well as by the schema.
 */
export const requiredApprovalsOf = (
  raw: unknown,
  electorate: number
): RequiredApprovals | undefined => {
  if (raw === undefined || raw === 'any') return undefined
  const count = countOf(raw, electorate)
  if (count === undefined) {
    return {
      ok: false,
      reason: `require is any, all, majority or a whole number from 1 to ${String(MAX_REQUIRED_APPROVALS)}`,
    }
  }
  if (electorate === 0 || count > electorate) {
    return {
      ok: false,
      reason: `require is ${String(raw)}, which needs ${String(Math.max(count, 1))} approvals, but the request reached ${String(electorate)} approver${electorate === 1 ? '' : 's'}`,
    }
  }
  return { ok: true, required: count }
}

/** The answers a request requiring a quorum holds. */
export interface QuorumCount {
  readonly approvals: number
  readonly rejections: number
  /** The approvers who have not answered and still hold an account. */
  readonly unanswered: number
  readonly required: number
}

/**
 * What the answers decide: `approved` once enough approve, `rejected` once
 * fewer approvers are left who could approve than are required, `undefined`
 * while the request still waits.
 */
export const quorumDecisionOf = (count: QuorumCount): 'approved' | 'rejected' | undefined => {
  if (count.approvals >= count.required) return 'approved'
  return count.approvals + count.unanswered < count.required ? 'rejected' : undefined
}
