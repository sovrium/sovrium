/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { quorumDecisionOf, requiredApprovalsOf } from './approval-quorum-service'

describe('requiredApprovalsOf', () => {
  test('any, or no require, lets the first answer decide', () => {
    expect(requiredApprovalsOf(undefined, 3)).toBeUndefined()
    expect(requiredApprovalsOf('any', 3)).toBeUndefined()
  })

  test('all is every approver reached, majority more than half', () => {
    expect(requiredApprovalsOf('all', 3)).toEqual({ ok: true, required: 3 })
    expect(requiredApprovalsOf('majority', 3)).toEqual({ ok: true, required: 2 })
    expect(requiredApprovalsOf('majority', 4)).toEqual({ ok: true, required: 3 })
    expect(requiredApprovalsOf(2, 5)).toEqual({ ok: true, required: 2 })
  })

  test('a number above the approvers reached is refused, naming require and the count', () => {
    const refused = requiredApprovalsOf(2, 1)
    expect(refused?.ok).toBe(false)
    expect(refused?.ok === false && refused.reason).toContain('require is 2')
    expect(refused?.ok === false && refused.reason).toContain('reached 1 approver')
  })

  test('a request that reached nobody, or a value the step does not take, is refused', () => {
    expect(requiredApprovalsOf('all', 0)?.ok).toBe(false)
    expect(requiredApprovalsOf(0, 3)?.ok).toBe(false)
    expect(requiredApprovalsOf(51, 60)?.ok).toBe(false)
    expect(requiredApprovalsOf(1.5, 3)?.ok).toBe(false)
    expect(requiredApprovalsOf('most', 3)?.ok).toBe(false)
  })
})

describe('quorumDecisionOf', () => {
  test('approves once enough approve', () => {
    expect(quorumDecisionOf({ approvals: 2, rejections: 0, unanswered: 1, required: 2 })).toBe(
      'approved'
    )
  })

  test('rejects once too few are left who could approve', () => {
    expect(quorumDecisionOf({ approvals: 1, rejections: 2, unanswered: 0, required: 2 })).toBe(
      'rejected'
    )
    // With all, the first rejection decides.
    expect(quorumDecisionOf({ approvals: 0, rejections: 1, unanswered: 2, required: 3 })).toBe(
      'rejected'
    )
  })

  test('waits while the quorum can still be reached', () => {
    expect(
      quorumDecisionOf({ approvals: 0, rejections: 1, unanswered: 2, required: 2 })
    ).toBeUndefined()
  })

  test('an erased approver who never answered shrinks what can be reached', () => {
    expect(quorumDecisionOf({ approvals: 1, rejections: 0, unanswered: 0, required: 2 })).toBe(
      'rejected'
    )
  })
})
