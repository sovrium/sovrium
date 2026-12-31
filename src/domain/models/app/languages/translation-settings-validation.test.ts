/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTranslationSettings } from './translation-settings-validation'

const supported = [{ code: 'en' }, { code: 'fr' }]

describe('validateTranslationSettings', () => {
  test('accepts settings naming declared languages, and an app without settings', () => {
    expect(validateTranslationSettings({})).toBe(true)
    expect(validateTranslationSettings({ languages: { supported } })).toBe(true)
    expect(
      validateTranslationSettings({
        languages: {
          supported,
          translation: {
            formality: { fr: 'informal' },
            glossary: [{ term: 'workspace', translations: { fr: 'espace de travail' } }],
          },
        },
      })
    ).toBe(true)
    expect(
      validateTranslationSettings({
        languages: { supported, translation: { formality: 'formal' } },
      })
    ).toBe(true)
  })

  test('refuses a glossary translation in an undeclared language', () => {
    expect(
      validateTranslationSettings({
        languages: {
          supported,
          translation: {
            glossary: [{ term: 'workspace', translations: { de: 'Arbeitsbereich' } }],
          },
        },
      })
    ).toBe(
      'languages.translation.glossary gives the term "workspace" a translation in "de", which is not one of the app\'s languages (en, fr): add it to languages.supported, or remove that translation.'
    )
  })

  test('refuses a per-language formality naming an undeclared language', () => {
    expect(
      validateTranslationSettings({
        languages: { supported, translation: { formality: { de: 'formal' } } },
      })
    ).toBe(
      'languages.translation.formality names "de", which is not one of the app\'s languages (en, fr): add it to languages.supported, or remove it.'
    )
  })
})
