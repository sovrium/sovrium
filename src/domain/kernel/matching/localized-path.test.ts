/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  claimedPagePaths,
  findPageRoute,
  isLocalizedPagePath,
  languageOwnAddresses,
  leadingLanguageOf,
  localizedPageAddresses,
  oneLanguageAddress,
  pageRoutePatterns,
  primaryPagePath,
  withLanguagePrefix,
  withLanguageSegment,
  type DeclaredPagePath,
} from './localized-path'

const LANGUAGES = ['en', 'fr'] as const
const MANIFESTO = { en: '/manifesto', fr: '/manifeste' } as const
const JOURNAL = { en: '/blog/:slug', fr: '/articles/:slug' } as const

describe('isLocalizedPagePath', () => {
  test('tells a per-language map from a plain path', () => {
    expect(isLocalizedPagePath(MANIFESTO)).toBe(true)
    expect(isLocalizedPagePath('/about')).toBe(false)
  })
})

describe('withLanguagePrefix', () => {
  test('prefixes a language-agnostic path once', () => {
    expect(withLanguagePrefix('fr', '/about')).toBe('/fr/about')
  })

  test('gives the root path its language root, slash kept', () => {
    expect(withLanguagePrefix('fr', '/')).toBe('/fr/')
  })

  test('substitutes a :lang segment instead of prefixing', () => {
    expect(withLanguagePrefix('fr', '/:lang/about')).toBe('/fr/about')
    expect(withLanguagePrefix('fr', '/:lang')).toBe('/fr')
  })
})

describe('withLanguageSegment', () => {
  test('prefixes a concrete path as written, never substituting a `:lang` in it', () => {
    expect(withLanguageSegment('fr', '/')).toBe('/fr/')
    expect(withLanguageSegment('fr', '//host/:lang')).toBe('/fr//host/:lang')
  })
})

describe('leadingLanguageOf', () => {
  test('names the language a path starts with', () => {
    expect(leadingLanguageOf('/fr/pricing', LANGUAGES)).toBe('fr')
    expect(leadingLanguageOf('/fr/', LANGUAGES)).toBe('fr')
  })

  test('answers undefined for a path naming no declared language', () => {
    expect(leadingLanguageOf('/about', LANGUAGES)).toBeUndefined()
    expect(leadingLanguageOf('/de/about', LANGUAGES)).toBeUndefined()
    expect(leadingLanguageOf('/', LANGUAGES)).toBeUndefined()
  })
})

describe('languageOwnAddresses', () => {
  const PATHS = ['/', '/about', '/en/pricing', '/fr/pricing', '/fr/mentions-legales']

  test('prefixes a language-agnostic path and keeps the language’s own pages as written', () => {
    expect(languageOwnAddresses(PATHS, 'fr', LANGUAGES)).toEqual([
      '/fr/',
      '/fr/about',
      '/fr/pricing',
      '/fr/mentions-legales',
    ])
  })

  test('drops another language’s pages rather than prefixing them again', () => {
    expect(languageOwnAddresses(PATHS, 'en', LANGUAGES)).toEqual([
      '/en/',
      '/en/about',
      '/en/pricing',
    ])
  })

  test('substitutes a :lang segment and gives each translated slug only to its language', () => {
    const paths = ['/:lang/blog', ...pageRoutePatterns(MANIFESTO)]
    expect(languageOwnAddresses(paths, 'en', LANGUAGES)).toEqual(['/en/blog', '/en/manifesto'])
    expect(languageOwnAddresses(paths, 'fr', LANGUAGES)).toEqual(['/fr/blog', '/fr/manifeste'])
  })
})

describe('oneLanguageAddress', () => {
  test('keeps a language-agnostic path unprefixed, the root included', () => {
    expect(oneLanguageAddress('fr', '/')).toBe('/')
    expect(oneLanguageAddress('fr', '/a-propos')).toBe('/a-propos')
  })

  test('fills a :lang segment and keeps a path already naming the language', () => {
    expect(oneLanguageAddress('fr', '/:lang/blog')).toBe('/fr/blog')
    expect(oneLanguageAddress('fr', '/fr/mentions-legales')).toBe('/fr/mentions-legales')
  })
})

describe('localizedPageAddresses / pageRoutePatterns', () => {
  test('a per-language path is served at each prefixed value', () => {
    expect(localizedPageAddresses(MANIFESTO)).toEqual([
      { language: 'en', path: '/en/manifesto' },
      { language: 'fr', path: '/fr/manifeste' },
    ])
    expect(pageRoutePatterns(MANIFESTO)).toEqual(['/en/manifesto', '/fr/manifeste'])
  })

  test('a plain path is its own single route and has no localized address', () => {
    expect(localizedPageAddresses('/about')).toEqual([])
    expect(pageRoutePatterns('/about')).toEqual(['/about'])
  })
})

describe('primaryPagePath', () => {
  test('returns a plain path unchanged', () => {
    expect(primaryPagePath('/blog/:slug')).toBe('/blog/:slug')
  })

  test('returns the preferred language address of a per-language path', () => {
    expect(primaryPagePath(MANIFESTO, 'fr')).toBe('/fr/manifeste')
  })

  test('falls back to the first address when the preferred language is absent', () => {
    expect(primaryPagePath(MANIFESTO)).toBe('/en/manifesto')
    expect(primaryPagePath(MANIFESTO, 'de')).toBe('/en/manifesto')
  })
})

describe('findPageRoute', () => {
  const pages = [
    { name: 'about', path: '/about' },
    { name: 'manifesto', path: MANIFESTO },
    { name: 'journal', path: JOURNAL },
  ] as const

  test('matches a plain path as before, with no language', () => {
    const match = findPageRoute(pages, '/about')
    expect(match?.page.name).toBe('about')
    expect(match?.index).toBe(0)
    expect(match?.language).toBeUndefined()
  })

  test('names the pattern that matched', () => {
    expect(findPageRoute(pages, '/fr/articles/spring')?.pattern).toBe('/fr/articles/:slug')
    expect(findPageRoute(pages, '/about')?.pattern).toBe('/about')
  })

  test('matches each translated slug, naming its language', () => {
    expect(findPageRoute(pages, '/fr/manifeste')).toMatchObject({ index: 1, language: 'fr' })
    expect(findPageRoute(pages, '/en/manifesto')).toMatchObject({ index: 1, language: 'en' })
  })

  test('captures the dynamic segment of a translated path', () => {
    expect(findPageRoute(pages, '/fr/articles/spring')).toMatchObject({
      index: 2,
      language: 'fr',
      params: { slug: 'spring' },
    })
  })

  test('does not match the slug of the other language', () => {
    expect(findPageRoute(pages, '/fr/manifesto')).toBeUndefined()
    expect(findPageRoute(pages, '/manifeste')).toBeUndefined()
  })
})

const answering = (paths: readonly DeclaredPagePath[], address: string) =>
  findPageRoute(
    paths.map((path) => ({ path })),
    address
  )

describe('findPageRoute, when several pages match', () => {
  test('the written-out page answers wherever it is declared, and keeps its own index', () => {
    const paths = ['/people/:id', '/people/to-review']
    expect(answering(paths, '/people/to-review')).toMatchObject({ index: 1, params: {} })
    expect(answering(paths, '/people/42')).toMatchObject({ index: 0, params: { id: '42' } })
  })

  test('a translated slug answers before a parameter of its own language', () => {
    const paths = ['/fr/:slug', { en: '/about', fr: '/a-propos' }]
    expect(answering(paths, '/fr/a-propos')).toMatchObject({ index: 1, language: 'fr' })
  })

  test('two paths of the same shape: the first declared answers', () => {
    expect(answering(['/people/:slug', '/people/:id'], '/people/42')).toMatchObject({ index: 0 })
  })
})

describe('claimedPagePaths', () => {
  test('lists every address of every page, with the page and its index', () => {
    const pages = [
      { name: 'about', path: '/about' },
      { name: 'manifesto', path: MANIFESTO },
    ]
    expect(
      claimedPagePaths(pages).map(({ page, index, path }) => [page.name, index, path])
    ).toEqual([
      ['about', 0, '/about'],
      ['manifesto', 1, '/en/manifesto'],
      ['manifesto', 1, '/fr/manifeste'],
    ])
  })
})
