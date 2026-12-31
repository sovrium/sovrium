/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiGenerateActionSchema } from './generate'

describe('AiGenerateActionSchema', () => {
  test('should accept minimal generate action', () => {
    const input = {
      name: 'genText',
      type: 'ai',
      operator: 'generate',
      props: {
        prompt: 'Hello world',
      },
    }
    const result = Schema.decodeUnknownSync(AiGenerateActionSchema)(input)
    expect(result.props.prompt).toBe('Hello world')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'genFull',
      type: 'ai',
      operator: 'generate',
      props: {
        prompt: '{{trigger.data.text}}',
        systemPrompt: 'You are a helpful assistant',
        connection: 'my-anthropic',
        temperature: 0.7,
        maxTokens: 1000,
        responseFormat: 'json',
      },
    }
    const result = Schema.decodeUnknownSync(AiGenerateActionSchema)(input)
    expect(result.props.temperature).toBe(0.7)
    expect(result.props.responseFormat).toBe('json')
  })

  test('should name neither a provider nor a model: AI_PROVIDER and AI_MODEL decide', () => {
    const props = Object.keys(AiGenerateActionSchema.fields.props.fields)
    expect(props).not.toContain('provider')
    expect(props).not.toContain('model')
  })

  test('should reject temperature out of range', () => {
    const input = {
      name: 'bad',
      type: 'ai',
      operator: 'generate',
      props: { prompt: 'y', temperature: 3 },
    }
    expect(() => Schema.decodeUnknownSync(AiGenerateActionSchema)(input)).toThrow()
  })
})
