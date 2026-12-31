/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiSentimentFieldSchema } from './ai-sentiment-field'

describe('AiSentimentFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiSentimentFieldSchema)

  const minimal = {
    name: 'sentiment',
    type: 'ai-sentiment',
    sourceFields: ['review_text'],
    computeOn: 'create',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-sentiment')
    expect(result.computeOn).toBe('create')
  })

  test('accepts multiple sourceFields', () => {
    const result = decode({
      ...minimal,
      sourceFields: ['review_title', 'review_text'],
    })
    expect(result.sourceFields).toHaveLength(2)
  })

  test('accepts optional AI parameters', () => {
    const result = decode({
      ...minimal,
      prompt: 'Analyze urgency',
    })
    expect(result.prompt).toBe('Analyze urgency')
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s`: a structured answer is always asked with temperature 0 and a budget sized from its shape',
    (key) => {
      expect(() =>
        Schema.decodeUnknownSync(AiSentimentFieldSchema)(
          { ...minimal, [key]: 1 },
          { onExcessProperty: 'error' }
        )
      ).toThrow(key)
    }
  )
})
