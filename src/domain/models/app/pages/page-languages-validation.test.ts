/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePageLanguages } from './page-languages-validation'

const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }

describe('validatePageLanguages', () => {
  test('accepts a page listing declared languages, the default among them, and a page listing none', () => {
    expect(
      validatePageLanguages({
        languages,
        pages: [{ name: 'about', languages: ['en'] }, { name: 'contact' }],
      })
    ).toBe(true)
  })

  test('refuses a list in an app that declares no languages', () => {
    expect(validatePageLanguages({ pages: [{ name: 'about', languages: ['en'] }] })).toBe(
      'Page "about" lists languages, but the app declares none: add a languages block, or remove the page\'s languages.'
    )
  })

  test('refuses a language the app does not declare, naming the app languages', () => {
    expect(
      validatePageLanguages({ languages, pages: [{ name: 'about', languages: ['en', 'de'] }] })
    ).toBe(
      'Page "about" lists "de", which is not one of the app\'s languages (en, fr): add it to languages.supported, or remove it from the page.'
    )
  })

  test('refuses a list leaving out the default language', () => {
    expect(
      validatePageLanguages({ languages, pages: [{ name: 'about', languages: ['fr'] }] })
    ).toBe(
      'Page "about" leaves out "en", the app\'s default language: a page is always published in its default language, so list en, or remove the page\'s languages to publish it in every language.'
    )
  })
})
