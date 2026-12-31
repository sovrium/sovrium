/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TranslationSettingsSchema } from './translation-settings'

const decode = Schema.decodeUnknownSync(TranslationSettingsSchema)

describe('TranslationSettingsSchema', () => {
  test('should accept a tone, a formality per language, a glossary and exclusions', () => {
    const settings = decode({
      tone: 'Warm and direct; short sentences.',
      formality: { de: 'formal', fr: 'informal' },
      glossary: [
        {
          term: 'workspace',
          translations: { fr: 'espace de travail', de: 'Arbeitsbereich' },
          note: 'The product area, never a desk.',
        },
      ],
      exclude: ['Sovrium', 'Linen & Co'],
    })
    expect(settings.glossary?.[0]?.translations['fr']).toBe('espace de travail')
    expect(settings.exclude).toEqual(['Sovrium', 'Linen & Co'])
  })

  test('should accept one formality for every language', () => {
    expect(decode({ formality: 'formal' }).formality).toBe('formal')
  })

  test('should refuse a formality that is not formal or informal', () => {
    expect(() => decode({ formality: 'casual' })).toThrow()
  })

  test('should refuse an empty glossary term', () => {
    expect(() => decode({ glossary: [{ term: '', translations: { fr: 'x' } }] })).toThrow()
  })

  test('should refuse an empty excluded term', () => {
    expect(() => decode({ exclude: [''] })).toThrow()
  })
})
