/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateLocalizedPagePaths, validatePageAddresses } from './localized-path-validation'

const bilingual = { supported: [{ code: 'en' }, { code: 'fr' }] }

describe('validateLocalizedPagePaths', () => {
  test('accepts a map naming declared languages, beside plain-string pages', () => {
    expect(
      validateLocalizedPagePaths({
        languages: bilingual,
        pages: [
          { name: 'home', path: '/' },
          { name: 'manifesto', path: { en: '/manifesto', fr: '/manifeste' } },
          { name: 'pricing-fr', path: '/fr/pricing' },
        ],
      })
    ).toBe(true)
  })

  test('leaves an app with only plain-string pages unjudged, even when two share an address', () => {
    expect(
      validateLocalizedPagePaths({
        languages: bilingual,
        pages: [
          { name: 'about', path: '/about' },
          { name: 'about-fr', path: '/fr/about' },
        ],
      })
    ).toBe(true)
  })

  test('refuses a language not in languages.supported, naming the page, the code and the path', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [{ name: 'manifesto', path: { en: '/manifesto', de: '/manifest' } }],
    })
    expect(result).toBe(
      'Page "manifesto" declares a path for language "de" (/manifest), but languages.supported declares en, fr'
    )
  })

  test('refuses a map in an app that declares no languages', () => {
    const result = validateLocalizedPagePaths({
      pages: [{ name: 'manifesto', path: { en: '/manifesto' } }],
    })
    expect(result).toBe(
      'Page "manifesto" declares a path for language "en" (/manifesto), but the app declares no languages'
    )
  })

  test('refuses a value that already carries a language prefix', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [{ name: 'manifesto', path: { en: '/manifesto', fr: '/fr/manifeste' } }],
    })
    expect(result).toBe(
      'Page "manifesto" writes its "fr" path as /fr/manifeste; write /manifeste instead, the /fr prefix is added for you'
    )
  })

  test('refuses a :lang segment inside a value, naming the page, the language and the path', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [{ name: 'manifesto', path: { en: '/manifesto', fr: '/:lang/manifeste' } }],
    })
    expect(result).toBe(
      'Page "manifesto" writes its path for language "fr" (/:lang/manifeste) with a :lang segment; the map\'s key already names the language, so remove :lang'
    )
  })

  test('accepts a parameter whose name merely starts with lang', () => {
    expect(
      validateLocalizedPagePaths({
        languages: bilingual,
        pages: [{ name: 'guide', path: { en: '/guide/:language', fr: '/guide/:language' } }],
      })
    ).toBe(true)
  })

  test('refuses two maps claiming the same localized address', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [
        { name: 'manifesto', path: { en: '/manifesto', fr: '/manifeste' } },
        { name: 'charter', path: { en: '/charter', fr: '/manifeste' } },
      ],
    })
    expect(result).toBe(
      'Pages "manifesto" and "charter" both claim /fr/manifeste; each localized address belongs to one page'
    )
  })

  test('refuses a map colliding with a plain path served under every language', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [
        { name: 'manifesto', path: { en: '/manifesto', fr: '/manifeste' } },
        { name: 'legacy', path: '/manifesto' },
      ],
    })
    expect(result).toBe(
      'Pages "manifesto" and "legacy" both claim /en/manifesto; each localized address belongs to one page'
    )
  })

  test('refuses a map colliding with a plain path that names its language', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [
        { name: 'manifesto', path: { en: '/manifesto', fr: '/manifeste' } },
        { name: 'manifeste-fr', path: '/fr/manifeste' },
      ],
    })
    expect(result).toBe(
      'Pages "manifesto" and "manifeste-fr" both claim /fr/manifeste; each localized address belongs to one page'
    )
  })

  test('compares dynamic segments by position, not by parameter name', () => {
    const result = validateLocalizedPagePaths({
      languages: bilingual,
      pages: [
        { name: 'post', path: { en: '/blog/:slug', fr: '/articles/:slug' } },
        { name: 'article-fr', path: '/fr/articles/:id' },
      ],
    })
    expect(result).toBe(
      'Pages "post" and "article-fr" both claim /fr/articles/:slug; each localized address belongs to one page'
    )
  })

  test('accepts one slug shared by two languages of a page, and a slug another language uses elsewhere', () => {
    expect(
      validateLocalizedPagePaths({
        languages: bilingual,
        pages: [
          { name: 'contact', path: { en: '/contact', fr: '/contact' } },
          { name: 'pricing-en', path: '/en/pricing' },
          { name: 'tarifs', path: { fr: '/pricing' } },
        ],
      })
    ).toBe(true)
  })
})

describe('validatePageAddresses', () => {
  test('reports a per-language path refusal before a redirect one', () => {
    const result = validatePageAddresses({
      languages: bilingual,
      pages: [
        { name: 'about', path: '/about' },
        { name: 'manifesto', path: { en: '/manifesto', de: '/manifest' } },
      ],
      redirects: [{ from: '/about', to: '/team' }],
    })
    expect(result).toContain('Page "manifesto" declares a path for language "de"')
  })

  test('still refuses a redirect that shadows a page', () => {
    const result = validatePageAddresses({
      languages: bilingual,
      pages: [{ name: 'about', path: '/about' }],
      redirects: [{ from: '/about', to: '/team' }],
    })
    expect(result).not.toBe(true)
  })
})
