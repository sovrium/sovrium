/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiTranslateFieldSchema } from './ai-translate-field'

describe('AiTranslateFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiTranslateFieldSchema)

  const minimal = {
    name: 'description_fr',
    type: 'ai-translate',
    sourceFields: ['description_en'],
    targetLanguage: 'fr',
    computeOn: 'both',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-translate')
    expect(result.targetLanguage).toBe('fr')
    expect(result.sourceFields).toEqual(['description_en'])
  })

  test('accepts config with all optional fields', () => {
    const result = decode({
      ...minimal,
      prompt: 'Translate formally',
      systemPrompt: 'You are a translator',
    })
    expect(result.prompt).toBe('Translate formally')
  })

  test('accepts regional language code', () => {
    const result = decode({ ...minimal, targetLanguage: 'zh-CN' })
    expect(result.targetLanguage).toBe('zh-CN')
  })

  test('rejects invalid language code', () => {
    expect(() => decode({ ...minimal, targetLanguage: 'french' })).toThrow()
  })

  test('rejects multiple sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: ['field1', 'field2'] })).toThrow()
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s`: a structured answer is always asked with temperature 0 and a budget sized from its shape',
    (key) => {
      expect(() =>
        Schema.decodeUnknownSync(AiTranslateFieldSchema)(
          { ...minimal, [key]: 1 },
          { onExcessProperty: 'error' }
        )
      ).toThrow(key)
    }
  )
})
