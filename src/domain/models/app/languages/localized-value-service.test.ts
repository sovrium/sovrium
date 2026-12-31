/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ALL_LANGUAGES,
  localizeStoredCell,
  localizeStoredValue,
  requestedRecordLanguage,
  resolveLocalized,
  servedLanguageMap,
  storedLanguageMap,
} from './localized-value-service'
import type { Languages } from './language'

const languages: Languages = {
  default: 'en',
  fallback: 'fr',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch' },
  ],
} as Languages

const shirt = { en: 'Linen shirt', fr: 'Chemise en lin', de: 'Leinenhemd' }

describe('resolveLocalized', () => {
  test('reads the active language', () => {
    expect(resolveLocalized(shirt, 'fr', languages)).toBe('Chemise en lin')
    expect(resolveLocalized(shirt, 'de', languages)).toBe('Leinenhemd')
  })

  test('matches a regional spelling to its base code', () => {
    expect(resolveLocalized(shirt, 'fr-FR', languages)).toBe('Chemise en lin')
  })

  test('falls back to languages.fallback, then languages.default', () => {
    expect(resolveLocalized({ en: 'Linen trousers', fr: 'Pantalon en lin' }, 'de', languages)).toBe(
      'Pantalon en lin'
    )
    expect(resolveLocalized({ en: 'Linen scarf' }, 'de', languages)).toBe('Linen scarf')
  })

  test('falls back to the default when no fallback is declared', () => {
    const noFallback = { ...languages, fallback: undefined } as Languages
    expect(resolveLocalized({ en: 'Linen trousers', fr: 'Pantalon' }, 'de', noFallback)).toBe(
      'Linen trousers'
    )
  })

  test('reads any declared language when the chain holds none', () => {
    expect(resolveLocalized({ de: 'Leinenhemd' }, 'en', languages)).toBe('Leinenhemd')
  })

  test('never serves a language the app does not declare', () => {
    expect(resolveLocalized({ en: 'Linen shirt', it: 'Camicia' }, 'it', languages)).toBe(
      'Linen shirt'
    )
    expect(resolveLocalized({ it: 'Camicia' }, 'it', languages)).toBeUndefined()
  })

  test('skips an empty value', () => {
    expect(resolveLocalized({ en: 'Linen shirt', fr: '' }, 'fr', languages)).toBe('Linen shirt')
  })
})

describe('servedLanguageMap', () => {
  test('keeps the declared languages only', () => {
    expect(servedLanguageMap({ en: 'a', it: 'b', fr: 'c' }, languages)).toEqual({
      en: 'a',
      fr: 'c',
    })
  })

  test('is undefined when nothing declared remains', () => {
    expect(servedLanguageMap({ it: 'b' }, languages)).toBeUndefined()
  })
})

describe('storedLanguageMap', () => {
  test('keeps a map as it is', () => {
    expect(storedLanguageMap(shirt, languages)).toEqual(shirt)
  })

  test('parses the JSON text SQLite returns', () => {
    expect(storedLanguageMap(JSON.stringify(shirt), languages)).toEqual(shirt)
  })

  test('reads a plain string as the default-language value', () => {
    expect(storedLanguageMap('Linen shirt', languages)).toEqual({ en: 'Linen shirt' })
  })

  test('is undefined for no value', () => {
    expect(storedLanguageMap(null, languages)).toBeUndefined()
    expect(storedLanguageMap('', languages)).toBeUndefined()
  })
})

describe('localizeStoredValue', () => {
  test('resolves one language', () => {
    expect(localizeStoredValue(JSON.stringify(shirt), 'de', languages)).toBe('Leinenhemd')
  })

  test('returns the declared map under *', () => {
    expect(localizeStoredValue({ en: 'a', it: 'b' }, ALL_LANGUAGES, languages)).toEqual({
      en: 'a',
    })
  })

  test('is undefined for no value', () => {
    expect(localizeStoredValue(null, 'en', languages)).toBeUndefined()
    expect(localizeStoredValue({ it: 'b' }, ALL_LANGUAGES, languages)).toBeUndefined()
  })
})

describe('requestedRecordLanguage', () => {
  test('reads ?lang= first, by code or locale', () => {
    expect(requestedRecordLanguage(languages, 'fr', 'de')).toBe('fr')
    expect(requestedRecordLanguage(languages, 'de-DE', undefined)).toBe('de')
  })

  test('keeps the wildcard', () => {
    expect(requestedRecordLanguage(languages, '*', 'fr')).toBe(ALL_LANGUAGES)
  })

  test('ignores an undeclared ?lang=', () => {
    expect(requestedRecordLanguage(languages, 'it', undefined)).toBe('en')
    expect(requestedRecordLanguage(languages, 'it', 'fr')).toBe('fr')
  })

  test('takes the first declared language Accept-Language names', () => {
    expect(requestedRecordLanguage(languages, undefined, 'fr-CH, fr;q=0.9, en;q=0.8')).toBe('fr')
    expect(requestedRecordLanguage(languages, undefined, 'it-IT, de;q=0.7')).toBe('de')
  })

  test('reads the default otherwise', () => {
    expect(requestedRecordLanguage(languages, undefined, 'es-ES, es;q=0.9')).toBe('en')
    expect(requestedRecordLanguage(languages, undefined, undefined)).toBe('en')
  })

  test('is undefined for an app without languages', () => {
    expect(requestedRecordLanguage(undefined, 'fr', 'fr')).toBeUndefined()
  })
})

describe('localizeStoredCell', () => {
  test('resolves each map of a list', () => {
    expect(localizeStoredCell([shirt, { en: 'Linen scarf' }], 'fr', languages)).toEqual([
      'Chemise en lin',
      'Linen scarf',
    ])
  })

  test('resolves a single map', () => {
    expect(localizeStoredCell(shirt, 'en', languages)).toBe('Linen shirt')
  })
})
