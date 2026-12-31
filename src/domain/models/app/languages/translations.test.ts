/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TranslationKeySchema, TranslationsSchema } from './translations'

describe('TranslationKeySchema', () => {
  test('should accept valid keys with dots and hyphens', () => {
    const decode = Schema.decodeUnknownSync(TranslationKeySchema)
    expect(decode('common.save')).toBe('common.save')
    expect(decode('nav.home')).toBe('nav.home')
    expect(decode('errors.404')).toBe('errors.404')
  })

  test('should reject keys with spaces', () => {
    expect(() => Schema.decodeSync(TranslationKeySchema)('invalid key')).toThrow()
  })
})

describe('TranslationsSchema', () => {
  test('should accept valid translations record', () => {
    const result = Schema.decodeSync(TranslationsSchema)({
      en: { 'common.save': 'Save' },
      fr: { 'common.save': 'Enregistrer' },
    })
    expect(result['en']?.['common.save']).toBe('Save')
    expect(result['fr']?.['common.save']).toBe('Enregistrer')
  })

  test('should reject null input', () => {
    expect(() => Schema.decodeUnknownSync(TranslationsSchema)(null)).toThrow()
  })
})
