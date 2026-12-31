/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaresDraftAddresses,
  isPagePublishedIn,
  languagesShownOn,
  publishedCodesOf,
  shownLanguageEntries,
  withPublishedAddresses,
} from './page-languages-service'
import type { Languages } from '@/domain/models/app/languages'

const languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB' },
    { code: 'fr', locale: 'fr-FR' },
  ],
} as unknown as Languages

describe('isPagePublishedIn', () => {
  test('a page listing no languages is published in every language', () => {
    expect(isPagePublishedIn({}, languages, 'fr-FR')).toBe(true)
  })

  test('a page listing languages is published in those alone, in either spelling', () => {
    const about = { languages: ['en'] }
    expect(isPagePublishedIn(about, languages, 'en')).toBe(true)
    expect(isPagePublishedIn(about, languages, 'en-GB')).toBe(true)
    expect(isPagePublishedIn(about, languages, 'fr')).toBe(false)
    expect(isPagePublishedIn(about, languages, 'fr-FR')).toBe(false)
  })

  test('a language the app does not declare is answered as published', () => {
    expect(isPagePublishedIn({ languages: ['en'] }, languages, 'de')).toBe(true)
  })
})

describe('publishedCodesOf', () => {
  test('keeps the listed codes in the given order, or every code for a page listing none', () => {
    expect(publishedCodesOf({ languages: ['en'] }, ['en', 'fr'])).toEqual(['en'])
    expect(publishedCodesOf({}, ['en', 'fr'])).toEqual(['en', 'fr'])
  })
})

describe('shownLanguageEntries', () => {
  const i18n = { en: 'Hello', fr: 'Bonjour', 'fr-CA': 'Allô' }

  test('keeps every entry for a page listing no languages', () => {
    expect(shownLanguageEntries(i18n, undefined, languages, 'en')).toBe(i18n)
  })

  test('leaves out a draft language, in either spelling, unless the page is drawn in it', () => {
    expect(shownLanguageEntries(i18n, ['en'], languages, 'en-GB')).toEqual({ en: 'Hello' })
    expect(shownLanguageEntries(i18n, ['en'], languages, 'fr-FR')).toEqual(i18n)
  })
})

describe('languagesShownOn', () => {
  const withTranslations = {
    ...languages,
    translations: { en: { title: 'About' }, fr: { title: 'À propos' } },
  } as unknown as Languages

  test('leaves a draft language out of the translations and the languages a page carries', () => {
    const shown = languagesShownOn(
      { ...withTranslations, fallback: 'fr' } as Languages,
      { languages: ['en'] },
      'en-GB'
    )
    expect(shown?.translations).toEqual({ en: { title: 'About' } })
    expect(shown?.supported.map((language) => language.code)).toEqual(['en'])
    expect(shown?.fallback).toBeUndefined()
  })

  test('keeps the language a previewed draft is drawn in', () => {
    const shown = languagesShownOn(withTranslations, { languages: ['en'] }, 'fr')
    expect(shown?.supported.map((language) => language.code)).toEqual(['en', 'fr'])
    expect(shown?.translations).toEqual(withTranslations.translations)
  })

  test('is the app languages themselves for a page listing none', () => {
    expect(languagesShownOn(withTranslations, {}, 'en')).toBe(withTranslations)
  })
})

describe('withPublishedAddresses', () => {
  const about: { readonly path: Readonly<Record<string, string>>; readonly languages: string[] } = {
    path: { en: '/about', fr: '/a-propos', de: '/ueber-draftslug' },
    languages: ['en', 'fr'],
  }

  test('a path per language keeps the addresses of its published languages alone', () => {
    expect(withPublishedAddresses(about).path).toEqual({ en: '/about', fr: '/a-propos' })
    expect(declaresDraftAddresses([about])).toBe(true)
  })

  test('a page with one path, or listing no languages, is returned unchanged', () => {
    const single = { path: '/about', languages: ['en'] }
    const everywhere = { path: { en: '/about', fr: '/a-propos' } }
    const published = { path: { en: '/about', fr: '/a-propos' }, languages: ['en', 'fr'] }
    expect(withPublishedAddresses(single)).toBe(single)
    expect(withPublishedAddresses(everywhere)).toBe(everywhere)
    expect(withPublishedAddresses(published)).toBe(published)
    expect(declaresDraftAddresses([single, everywhere, published])).toBe(false)
  })
})
