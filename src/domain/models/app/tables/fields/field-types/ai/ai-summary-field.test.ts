/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiSummaryFieldSchema } from './ai-summary-field'

describe('AiSummaryFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiSummaryFieldSchema)

  const minimal = {
    name: 'ticket_summary',
    type: 'ai-summary',
    sourceFields: ['description'],
    computeOn: 'both',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-summary')
    expect(result.computeOn).toBe('both')
  })

  test('accepts config with maxLength', () => {
    const result = decode({ ...minimal, maxLength: 200 })
    expect(result.maxLength).toBe(200)
  })

  test('accepts manual computeOn', () => {
    const result = decode({ ...minimal, computeOn: 'manual' })
    expect(result.computeOn).toBe('manual')
  })

  test('accepts full config', () => {
    const result = decode({
      ...minimal,
      prompt: 'Write a one-sentence summary',
      systemPrompt: 'Be concise',
      temperature: 0.3,
      maxTokens: 100,
      maxLength: 100,
    })
    expect(result.prompt).toBe('Write a one-sentence summary')
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test('rejects non-positive maxLength', () => {
    expect(() => decode({ ...minimal, maxLength: 0 })).toThrow()
  })
})
