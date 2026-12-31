/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { languageAlternates, translatedSlugTarget } from './localized-alternates'

const LANGUAGES = ['en', 'fr'] as const
const MANIFESTO = { en: '/manifesto', fr: '/manifeste' } as const
const JOURNAL = { en: '/blog/:slug', fr: '/articles/:slug' } as const

describe('languageAlternates', () => {
  const routes = ['/en/pricing', '/fr/pricing', '/fr/mentions-legales', '/about']

  test('pairs a path naming its language with its declared twin, never prefixing it twice', () => {
    expect(
      languageAlternates({
        path: '/fr/pricing',
        address: '/fr/pricing',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([
      { language: 'en', path: '/en/pricing' },
      { language: 'fr', path: '/fr/pricing' },
    ])
  })

  test('advertises no alternate for a twin no page declares', () => {
    expect(
      languageAlternates({
        path: '/fr/mentions-legales',
        address: '/fr/mentions-legales',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([])
  })

  test('serves a language-agnostic path under every language', () => {
    expect(
      languageAlternates({ path: '/about', address: '/about', routes, languages: LANGUAGES })
    ).toEqual([
      { language: 'en', path: '/en/about' },
      { language: 'fr', path: '/fr/about' },
    ])
  })

  test('names each translated slug of a per-language path', () => {
    expect(
      languageAlternates({
        path: MANIFESTO,
        address: '/fr/manifeste',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([
      { language: 'en', path: '/en/manifesto' },
      { language: 'fr', path: '/fr/manifeste' },
    ])
  })

  test('carries the captured dynamic value into every language, by position', () => {
    expect(
      languageAlternates({
        path: { en: '/blog/:slug', fr: '/articles/:id' },
        address: '/fr/articles/spring',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([
      { language: 'en', path: '/en/blog/spring' },
      { language: 'fr', path: '/fr/articles/spring' },
    ])
  })

  test('re-encodes a captured value, so it never changes the address shape', () => {
    expect(
      languageAlternates({
        path: { en: '/blog/:slug', fr: '/articles/:slug' },
        address: '/fr/articles/caf%C3%A9%2Fx%3Fy',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([
      { language: 'en', path: '/en/blog/caf%C3%A9%2Fx%3Fy' },
      { language: 'fr', path: '/fr/articles/caf%C3%A9%2Fx%3Fy' },
    ])
  })

  test('keeps the separators of a wildcard value and encodes each segment', () => {
    expect(
      languageAlternates({
        path: { en: '/docs/:rest*', fr: '/guides/:rest*' },
        address: '/fr/guides/a b/c',
        routes,
        languages: LANGUAGES,
      })
    ).toEqual([
      { language: 'en', path: '/en/docs/a%20b/c' },
      { language: 'fr', path: '/fr/guides/a%20b/c' },
    ])
  })

  test('lists alternates in the declared language order', () => {
    expect(
      languageAlternates({
        path: { fr: '/manifeste', en: '/manifesto' },
        address: '/fr/manifeste',
        routes,
        languages: LANGUAGES,
      }).map((alternate) => alternate.language)
    ).toEqual(['en', 'fr'])
  })

  test('substitutes no `:lang` the request wrote: only a declared one', () => {
    expect(
      languageAlternates({ path: '/:rest*', address: '//host/:lang', routes, languages: LANGUAGES })
    ).toEqual([
      { language: 'en', path: '/en//host/:lang' },
      { language: 'fr', path: '/fr//host/:lang' },
    ])
  })

  test('has no alternate in a single-language app', () => {
    expect(
      languageAlternates({ path: '/about', address: '/about', routes, languages: ['en'] })
    ).toEqual([])
  })
})

describe('translatedSlugTarget', () => {
  const pages = [
    { name: 'about', path: '/about' },
    { name: 'manifesto', path: MANIFESTO },
    { name: 'journal', path: JOURNAL },
    { name: 'pricing', path: '/en/pricing' },
  ] as const

  test('sends the other language’s slug to the requested language’s own', () => {
    expect(translatedSlugTarget(pages, '/fr/manifesto', LANGUAGES)?.path).toBe('/fr/manifeste')
    expect(translatedSlugTarget(pages, '/en/manifeste', LANGUAGES)?.path).toBe('/en/manifesto')
  })

  test('carries a captured dynamic value across', () => {
    expect(translatedSlugTarget(pages, '/fr/blog/spring', LANGUAGES)?.path).toBe(
      '/fr/articles/spring'
    )
  })

  test('never lets a captured value lead the target off the site', () => {
    const reordered = [{ name: 'odd', path: { en: '/:lang/:slug', fr: '/:slug/:lang' } }]
    expect(translatedSlugTarget(reordered, '/fr/%5Cevil.example', LANGUAGES)?.path).toBe(
      '/%5Cevil.example/fr'
    )
  })

  test('leaves a plain path alone', () => {
    expect(translatedSlugTarget(pages, '/fr/pricing', LANGUAGES)).toBeUndefined()
    expect(translatedSlugTarget(pages, '/fr/nope', LANGUAGES)).toBeUndefined()
  })

  test('gives no address in a language the map omits', () => {
    const englishOnly = [{ name: 'charter', path: { en: '/charter' } }]
    expect(translatedSlugTarget(englishOnly, '/fr/charter', LANGUAGES)).toBeUndefined()
  })

  test('answers nothing for a path naming no language', () => {
    expect(translatedSlugTarget(pages, '/manifesto', LANGUAGES)).toBeUndefined()
  })
})
