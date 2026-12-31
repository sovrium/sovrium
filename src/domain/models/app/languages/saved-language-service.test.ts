/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readSavedLanguage, savedLanguageEntry, withSavedLanguage } from './saved-language-service'
import type { Languages } from './language'

const languages: Languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
}

describe('readSavedLanguage', () => {
  test('reads a saved code as the declared locale', () => {
    expect(readSavedLanguage(languages, 'fr')).toBe('fr-FR')
    expect(readSavedLanguage(languages, 'fr-FR')).toBe('fr-FR')
  })

  test('falls back to the built-in word languages for an app that declares none', () => {
    expect(readSavedLanguage(undefined, 'fr')).toBe('fr-FR')
    expect(readSavedLanguage(undefined, 'en')).toBe('en-US')
  })

  test('reads a value naming no known language back as it was saved', () => {
    expect(readSavedLanguage(languages, 'de')).toBe('de')
  })
})

describe('savedLanguageEntry', () => {
  test('carries the reading when a language is saved', () => {
    expect(savedLanguageEntry(languages, 'fr')).toEqual({ language: 'fr-FR' })
  })

  test('carries no key when nothing is saved', () => {
    expect(savedLanguageEntry(languages, null)).toEqual({})
    expect(savedLanguageEntry(languages, undefined)).toEqual({})
    expect(savedLanguageEntry(languages, '')).toEqual({})
  })
})

describe('withSavedLanguage', () => {
  test('replaces the stored language with its reading', () => {
    expect(withSavedLanguage(languages, { name: 'Léna', language: 'fr' })).toEqual({
      name: 'Léna',
      language: 'fr-FR',
    })
  })

  test('drops the key when nothing is saved', () => {
    const marc: { readonly name: string; readonly language?: string } = { name: 'Marc' }
    expect(withSavedLanguage(languages, marc)).toEqual({ name: 'Marc' })
  })
})
