/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiEnvSchema, aiEnvRefusal, parseAiEnvConfig } from './ai'

describe('AiEnvSchema', () => {
  const decode = Schema.decodeUnknownSync(AiEnvSchema)

  test('accepts empty config (all fields optional)', () => {
    const result = decode({})
    expect(result).toEqual({})
  })

  test('accepts valid full config', () => {
    const result = decode({
      provider: 'openai',
      apiKey: 'sk-test-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
      temperature: '0.7',
      maxTokens: '4096',
      embeddingModel: 'text-embedding-3-small',
      embeddingDimensions: '1536',
    })
    expect(result.provider).toBe('openai')
    expect(result.temperature).toBe(0.7)
    expect(result.maxTokens).toBe(4096)
    expect(result.embeddingDimensions).toBe(1536)
  })

  test('rejects invalid baseUrl', () => {
    expect(() => decode({ baseUrl: 'not-a-url' })).toThrow()
  })

  test('rejects temperature out of range', () => {
    expect(() => decode({ temperature: '1.5' })).toThrow()
  })

  test('rejects negative maxTokens', () => {
    expect(() => decode({ maxTokens: '-1' })).toThrow()
  })

  test('rejects non-integer embeddingDimensions', () => {
    expect(() => decode({ embeddingDimensions: '1.5' })).toThrow()
  })

  test('rejects empty provider string', () => {
    expect(() => decode({ provider: '' })).toThrow()
  })
})

describe('aiEnvRefusal', () => {
  test('passes an environment with no AI variable, or only valid ones', () => {
    expect(aiEnvRefusal({})).toBeUndefined()
    expect(
      aiEnvRefusal({
        AI_TEMPERATURE: '0.2',
        AI_MAX_TOKENS: '2048',
        AI_EMBEDDING_DIMENSIONS: '1536',
        AI_BASE_URL: 'https://models.internal/v1',
      })
    ).toBeUndefined()
  })

  test('treats a blank value as unset', () => {
    expect(aiEnvRefusal({ AI_TEMPERATURE: '  ', AI_PROVIDER: '' })).toBeUndefined()
  })

  test('names the variable and the value, never the property', () => {
    expect(aiEnvRefusal({ AI_TEMPERATURE: '1.5' })).toBe(
      'AI_TEMPERATURE must be a number between 0 and 1 (got "1.5").'
    )
    expect(aiEnvRefusal({ AI_MAX_TOKENS: '-5' })).toBe(
      'AI_MAX_TOKENS must be a positive integer (got "-5").'
    )
    expect(aiEnvRefusal({ AI_EMBEDDING_DIMENSIONS: '1536.5' })).toBe(
      'AI_EMBEDDING_DIMENSIONS must be a positive integer (got "1536.5").'
    )
    expect(aiEnvRefusal({ AI_BASE_URL: 'ftp://models.internal' })).toBe(
      'AI_BASE_URL must be an http:// or https:// address (got "ftp://models.internal").'
    )
  })

  test('refuses a value that is not a number at all', () => {
    expect(aiEnvRefusal({ AI_TEMPERATURE: 'warm' })).toContain('AI_TEMPERATURE')
  })
})

describe('parseAiEnvConfig', () => {
  test('decodes the AI variables into settings', () => {
    expect(parseAiEnvConfig({ AI_PROVIDER: 'ollama', AI_TEMPERATURE: '0.3' })).toEqual({
      provider: 'ollama',
      temperature: 0.3,
    })
  })

  test("reads the key from the provider's own variable when AI_API_KEY is unset", () => {
    expect(parseAiEnvConfig({ AI_PROVIDER: 'google', GOOGLE_API_KEY: 'g-key' }).apiKey).toBe(
      'g-key'
    )
    expect(
      parseAiEnvConfig({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: ' a-key ' }).apiKey
    ).toBe('a-key')
    expect(parseAiEnvConfig({ AI_PROVIDER: 'mistral', MISTRAL_API_KEY: 'm-key' }).apiKey).toBe(
      'm-key'
    )
    expect(parseAiEnvConfig({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'o-key' }).apiKey).toBe(
      'o-key'
    )
  })

  test('prefers AI_API_KEY over the provider alias', () => {
    expect(
      parseAiEnvConfig({ AI_PROVIDER: 'google', AI_API_KEY: 'generic', GOOGLE_API_KEY: 'alias' })
        .apiKey
    ).toBe('generic')
  })

  test('leaves the key unset when neither variable holds one', () => {
    expect(parseAiEnvConfig({ AI_PROVIDER: 'google', GOOGLE_API_KEY: '  ' }).apiKey).toBeUndefined()
    expect(parseAiEnvConfig({ GOOGLE_API_KEY: 'g-key' }).apiKey).toBeUndefined()
  })
})
