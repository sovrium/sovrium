/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_ANSWER_CAP, resolveAnswerCap } from './answer-cap-service'

describe('resolveAnswerCap', () => {
  test("the call's own maxTokens wins over the instance's", () => {
    expect(resolveAnswerCap(200, 500)).toBe(200)
  })

  test("without one, the instance's AI_MAX_TOKENS", () => {
    expect(resolveAnswerCap(undefined, 500)).toBe(500)
  })

  test('with neither, 4,096 tokens', () => {
    expect(DEFAULT_ANSWER_CAP).toBe(4096)
    expect(resolveAnswerCap(undefined, undefined)).toBe(4096)
  })
})
