/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { i18nFields } from './i18n'

describe('i18nFields', () => {
  test('decodes a translation per language and refuses a non-string translation', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(i18nFields))
    expect(decode({ i18n: { 'fr-FR': { content: 'Bonjour' } } })).toEqual({
      i18n: { 'fr-FR': { content: 'Bonjour' } },
    })
    expect(() => decode({ i18n: { 'fr-FR': { content: 3 } } })).toThrow(
      'at ["i18n"]["fr-FR"]["content"]'
    )
  })

  test('refuses a language key that is not a language code, naming the key and the pattern', () => {
    // Effect 4 skips a Record entry whose KEY fails a pattern on the key
    // schema, so the pattern runs as a check over the decoded record instead:
    // `french` is refused rather than silently losing its entry.
    const decode = Schema.decodeUnknownSync(Schema.Struct(i18nFields))
    const input = { i18n: { french: { content: 'Bonjour' }, fr: { content: 'Salut' } } }
    expect(() => decode(input)).toThrow('at ["i18n"]["french"]')
    expect(() => decode(input)).toThrow('^[a-z]{2}(-[A-Z]{2})?$')
  })

  test('contains i18n field key', () => {
    expect(i18nFields).toHaveProperty('i18n')
  })
})
