/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiGenerateFieldSchema } from './ai-generate-field'

describe('AiGenerateFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiGenerateFieldSchema)

  const minimal = {
    name: 'marketing_copy',
    type: 'ai-generate',
    sourceFields: ['product_name'],
    prompt: 'Write a description for {{product_name}}.',
    computeOn: 'both',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-generate')
    expect(result.prompt).toContain('{{product_name}}')
  })

  test('accepts full config', () => {
    const result = decode({
      ...minimal,
      systemPrompt: 'You are a copywriter',
      temperature: 0.7,
      maxTokens: 500,
    })
    expect(result.systemPrompt).toBe('You are a copywriter')
  })

  test('rejects empty prompt', () => {
    expect(() => decode({ ...minimal, prompt: '' })).toThrow()
  })

  test('rejects missing prompt', () => {
    const { prompt: _, ...noPrompt } = minimal
    expect(() => decode(noPrompt)).toThrow()
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })
})
