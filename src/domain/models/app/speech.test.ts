/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SpeechLanguageSchema, SpeechQualitySchema } from './speech'

describe('SpeechQualitySchema', () => {
  test('admits exactly the two tiers', () => {
    const decodeQuality = Schema.decodeUnknownSync(SpeechQualitySchema)
    expect(decodeQuality('fast')).toBe('fast')
    expect(decodeQuality('accurate')).toBe('accurate')
    expect(() => decodeQuality('balanced')).toThrow()
  })
})

describe('SpeechLanguageSchema', () => {
  test('admits a lowercase ISO 639-1 code and nothing else', () => {
    const decodeLanguage = Schema.decodeUnknownSync(SpeechLanguageSchema)
    expect(decodeLanguage('fr')).toBe('fr')
    expect(decodeLanguage('en')).toBe('en')
    expect(() => decodeLanguage('fra')).toThrow()
    expect(() => decodeLanguage('FR')).toThrow()
    expect(() => decodeLanguage('')).toThrow()
  })
})
