/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiClassifyActionSchema } from './classify'

describe('AiClassifyActionSchema', () => {
  test('should accept valid classify action', () => {
    const input = {
      name: 'classifySentiment',
      type: 'ai',
      operator: 'classify',
      props: {
        input: '{{trigger.data.review}}',
        categories: ['positive', 'negative', 'neutral'],
      },
    }
    const result = Schema.decodeUnknownSync(AiClassifyActionSchema)(input)
    expect(result.props.categories).toHaveLength(3)
  })

  test('should reject fewer than 2 categories', () => {
    const input = {
      name: 'bad',
      type: 'ai',
      operator: 'classify',
      props: {
        input: 'text',
        categories: ['only-one'],
      },
    }
    expect(() => Schema.decodeUnknownSync(AiClassifyActionSchema)(input)).toThrow()
  })

  test('should accept prompt and systemPrompt', () => {
    const input = {
      name: 'classifyTicket',
      type: 'ai',
      operator: 'classify',
      props: {
        prompt: 'Classify this support ticket',
        systemPrompt: 'You are a triage assistant',
        input: '{{trigger.data.message}}',
        categories: ['bug', 'feature-request', 'question', 'billing'],
      },
    }
    const result = Schema.decodeUnknownSync(AiClassifyActionSchema)(input)
    expect(result.props.prompt).toBe('Classify this support ticket')
  })

  test('should name neither a provider nor a model: AI_PROVIDER and AI_MODEL decide', () => {
    const props = Object.keys(AiClassifyActionSchema.fields.props.fields)
    expect(props).not.toContain('provider')
    expect(props).not.toContain('model')
    expect(props).not.toContain('temperature')
    expect(props).not.toContain('maxTokens')
  })

  test('should accept with connection', () => {
    const input = {
      name: 'cls',
      type: 'ai',
      operator: 'classify',
      props: {
        input: 'text',
        categories: ['a', 'b'],
        connection: 'my-provider',
      },
    }
    const result = Schema.decodeUnknownSync(AiClassifyActionSchema)(input)
    expect(result.props.connection).toBe('my-provider')
  })
})
