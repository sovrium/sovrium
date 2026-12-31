/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiExtractActionSchema } from './extract'

describe('AiExtractActionSchema', () => {
  test('should accept valid extract action', () => {
    const input = {
      name: 'extractContact',
      type: 'ai',
      operator: 'extract',
      props: {
        input: '{{trigger.data.emailBody}}',
        schema: { name: 'string', email: 'string', phone: 'string' },
      },
    }
    const result = Schema.decodeUnknownSync(AiExtractActionSchema)(input)
    expect(result.props.schema).toHaveProperty('name')
  })

  test('should accept with connection', () => {
    const input = {
      name: 'ext',
      type: 'ai',
      operator: 'extract',
      props: {
        input: 'text',
        schema: { field: 'string' },
        connection: 'my-anthropic',
      },
    }
    const result = Schema.decodeUnknownSync(AiExtractActionSchema)(input)
    expect(result.props.connection).toBe('my-anthropic')
  })

  test('should accept optional prompt/systemPrompt', () => {
    const input = {
      name: 'ext',
      type: 'ai',
      operator: 'extract',
      props: {
        input: 'text',
        schema: { field: 'string' },
        prompt: 'Extract the fields',
        systemPrompt: 'You are a precise extractor',
      },
    }
    const result = Schema.decodeUnknownSync(AiExtractActionSchema)(input)
    expect(result.props.prompt).toBe('Extract the fields')
  })

  test('should name neither a provider nor a model: AI_PROVIDER and AI_MODEL decide', () => {
    const props = Object.keys(AiExtractActionSchema.fields.props.fields)
    expect(props).not.toContain('provider')
    expect(props).not.toContain('model')
    expect(props).not.toContain('temperature')
    expect(props).not.toContain('maxTokens')
  })

  test('should reject missing schema', () => {
    const input = {
      name: 'bad',
      type: 'ai',
      operator: 'extract',
      props: {
        input: 'text',
      },
    }
    expect(() => Schema.decodeUnknownSync(AiExtractActionSchema)(input)).toThrow()
  })
})
