/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_PUBLIC_WEBHOOK_BUDGET,
  REFUSAL_BUDGET,
  isRateLimited,
  recordRefusal,
  refusalBudgetSpent,
  webhookBudgetOf,
} from './webhook-rate-limit'

describe('refusal budget', () => {
  test('checking never counts: an address that only asks is never spent', () => {
    const scope = {}
    Array.from({ length: REFUSAL_BUDGET.maxRequests * 2 }, () =>
      refusalBudgetSpent(scope, '203.0.113.7')
    )
    expect(refusalBudgetSpent(scope, '203.0.113.7').limited).toBe(false)
  })

  test('is spent after the budgeted refusals, with a Retry-After inside the window', () => {
    const scope = {}
    Array.from({ length: REFUSAL_BUDGET.maxRequests - 1 }, () =>
      recordRefusal(scope, '203.0.113.7')
    )
    expect(refusalBudgetSpent(scope, '203.0.113.7').limited).toBe(false)
    recordRefusal(scope, '203.0.113.7')
    const spent = refusalBudgetSpent(scope, '203.0.113.7')
    expect(spent.limited).toBe(true)
    expect(spent.retryAfter).toBeGreaterThanOrEqual(1)
    expect(spent.retryAfter).toBeLessThanOrEqual(REFUSAL_BUDGET.windowSeconds)
  })

  test('is counted per address and per scope', () => {
    const scope = {}
    Array.from({ length: REFUSAL_BUDGET.maxRequests }, () => recordRefusal(scope, '203.0.113.7'))
    expect(refusalBudgetSpent(scope, '203.0.113.7').limited).toBe(true)
    expect(refusalBudgetSpent(scope, '203.0.113.8').limited).toBe(false)
    expect(refusalBudgetSpent({}, '203.0.113.7').limited).toBe(false)
  })
})

describe('webhook budgets', () => {
  test('a public webhook declaring no rateLimit gets the default budget', () => {
    expect(webhookBudgetOf({ type: 'webhook', method: 'POST' })).toEqual(
      DEFAULT_PUBLIC_WEBHOOK_BUDGET
    )
  })

  test('a declared rateLimit replaces the default', () => {
    const trigger = {
      type: 'webhook',
      method: 'POST',
      rateLimit: { maxRequests: 5, windowSeconds: 10 },
    } as const
    expect(webhookBudgetOf(trigger)).toEqual({ maxRequests: 5, windowSeconds: 10 })
  })

  test('a webhook with auth has no budget unless it declares one', () => {
    expect(
      webhookBudgetOf({ type: 'webhook', method: 'POST', auth: { type: 'session' } })
    ).toBeUndefined()
  })

  test('budgets are counted per trigger, so a fresh boot starts with fresh windows', () => {
    const config = { maxRequests: 1, windowSeconds: 60 }
    const first = {}
    expect(isRateLimited(first, 'orders', '203.0.113.7', config).limited).toBe(false)
    expect(isRateLimited(first, 'orders', '203.0.113.7', config).limited).toBe(true)
    expect(isRateLimited({}, 'orders', '203.0.113.7', config).limited).toBe(false)
  })
})
