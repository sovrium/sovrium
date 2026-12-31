/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  METERED_REFINEMENT_BUDGET,
  METERED_REQUESTER_REFINEMENT_SHARE,
  resolveRefinementBudget,
} from './ai-refinement-caps'

describe('resolveRefinementBudget', () => {
  test('a metered provider paces refinements to the default budget per 60 seconds', () => {
    expect(resolveRefinementBudget({ AI_PROVIDER: 'openai' })).toEqual({
      limit: METERED_REFINEMENT_BUDGET,
      requesterLimit: METERED_REQUESTER_REFINEMENT_SHARE,
      windowSeconds: 60,
    })
  })

  test('one requester’s share is 500 of the app’s 600', () => {
    expect(METERED_REQUESTER_REFINEMENT_SHARE).toBe(500)
    expect(METERED_REFINEMENT_BUDGET).toBe(600)
  })

  test('a local model or no provider has no window budget', () => {
    expect(resolveRefinementBudget({ AI_PROVIDER: 'ollama' }).limit).toBeUndefined()
    expect(resolveRefinementBudget({ AI_PROVIDER: 'ollama' }).requesterLimit).toBeUndefined()
    expect(resolveRefinementBudget({}).limit).toBeUndefined()
  })

  test('AI_CHAT_RATE_LIMIT=0 lifts it, and the window follows AI_CHAT_RATE_WINDOW', () => {
    expect(
      resolveRefinementBudget({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: '0' }).limit
    ).toBeUndefined()
    expect(
      resolveRefinementBudget({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: '0' }).requesterLimit
    ).toBeUndefined()
    expect(
      resolveRefinementBudget({ AI_PROVIDER: 'openai', AI_CHAT_RATE_WINDOW: '30' }).windowSeconds
    ).toBe(30)
  })

  test('a positive per-person chat limit does not resize the app-wide budget', () => {
    expect(resolveRefinementBudget({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: '5' }).limit).toBe(
      METERED_REFINEMENT_BUDGET
    )
  })
})
