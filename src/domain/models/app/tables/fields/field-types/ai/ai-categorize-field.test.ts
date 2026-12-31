/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiCategorizeFieldSchema } from './ai-categorize-field'

describe('AiCategorizeFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiCategorizeFieldSchema)

  const minimal = {
    name: 'department',
    type: 'ai-categorize',
    sourceFields: ['subject', 'description'],
    categories: ['billing', 'technical', 'general'],
    computeOn: 'create',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-categorize')
    expect(result.categories).toEqual(['billing', 'technical', 'general'])
  })

  test('accepts config with optional AI parameters', () => {
    const result = decode({
      ...minimal,
      prompt: 'Classify the ticket',
    })
    expect(result.prompt).toBe('Classify the ticket')
  })

  test('rejects fewer than 2 categories', () => {
    expect(() => decode({ ...minimal, categories: ['only-one'] })).toThrow()
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test('rejects invalid computeOn', () => {
    expect(() => decode({ ...minimal, computeOn: 'manual' })).toThrow()
  })

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s`: a structured answer is always asked with temperature 0 and a budget sized from its shape',
    (key) => {
      expect(() =>
        Schema.decodeUnknownSync(AiCategorizeFieldSchema)(
          { ...minimal, [key]: 1 },
          { onExcessProperty: 'error' }
        )
      ).toThrow(key)
    }
  )
})
