/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeAiModelWarnings } from './ai-model-warnings'

describe('computeAiModelWarnings', () => {
  test('warns when AI_MODEL is a cross-provider model identifier', () => {
    const warnings = computeAiModelWarnings('anthropic', 'gpt-4o')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/gpt-4o.*not.*known.*anthropic/i)
  })

  test('does not warn for a known model on the configured provider', () => {
    expect(computeAiModelWarnings('anthropic', 'claude-sonnet-5-6')).toEqual([])
  })

  test('does not warn for providers with open-ended model catalogues', () => {
    expect(computeAiModelWarnings('ollama', 'my-custom-finetuned-model')).toEqual([])
    expect(computeAiModelWarnings('openai-compatible', 'meta-llama/Meta-Llama-3.1-70B')).toEqual([])
  })

  test('treats a blank AI_MODEL as absent', () => {
    expect(computeAiModelWarnings('anthropic', '   ')).toEqual([])
  })
})
