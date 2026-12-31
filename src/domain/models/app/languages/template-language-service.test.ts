/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isDeclaredTemplateLocale, resolveTemplateLanguage } from './template-language-service'
import type { Languages } from './language'

const LANGUAGES: Languages = {
  default: 'en',
  fallback: 'fr',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch' },
  ],
  translations: {
    en: { title: 'Invoice', due: 'Due on' },
    fr: { due: 'À régler le' },
    de: {},
  },
} as Languages

describe('resolveTemplateLanguage', () => {
  test('a declared code picks its language and locale', () => {
    const language = resolveTemplateLanguage(LANGUAGES, 'fr')
    expect(language?.locale).toBe('fr-FR')
    expect(language?.translate('due')).toBe('À régler le')
  })

  test('a missing key falls back to the fallback language, then to the default', () => {
    const german = resolveTemplateLanguage(LANGUAGES, 'de')
    expect(german?.translate('due')).toBe('À régler le')
    expect(german?.translate('title')).toBe('Invoice')
    expect(german?.translate('absent')).toBeUndefined()
  })

  test('no locale, or one naming no declared language, renders in the default language', () => {
    expect(resolveTemplateLanguage(LANGUAGES, undefined)?.locale).toBe('en-GB')
    expect(resolveTemplateLanguage(LANGUAGES, 'pt')?.code).toBe('en')
  })

  test('an app without languages has none', () => {
    expect(resolveTemplateLanguage(undefined, 'fr')).toBeUndefined()
  })

  test('a literal locale is declared by its code or its locale', () => {
    expect(isDeclaredTemplateLocale(LANGUAGES, 'fr')).toBe(true)
    expect(isDeclaredTemplateLocale(LANGUAGES, 'fr-FR')).toBe(true)
    expect(isDeclaredTemplateLocale(LANGUAGES, 'pt')).toBe(false)
  })
})
