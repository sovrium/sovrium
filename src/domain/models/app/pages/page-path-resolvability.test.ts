/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findDeclaredPage, resolvesToDeclaredPage } from './page-path-resolvability'
import type { App, Page } from '@/domain/models/app'

/**
 * Unit tests for the page-resolution predicate every URL-canonicalizing
 * redirect is gated on.
 *
 * The E2E specs cover the
 * wire behaviour. These pin the boundary semantics the routing layer depends on
 * and that a live request is a clumsy way to probe: the two-pass
 * direct-then-language-stripped resolution, the `contentDir.index` base-path
 * fallback, and — most importantly — that a language prefix is never invented
 * for an app declaring no `languages`.
 */

const makePage = (path: string, overrides: Partial<Page> = {}): Page =>
  ({ name: path, path, components: [], ...overrides }) as Page

const makeApp = (pages: readonly Page[], languageCodes?: readonly string[]): App =>
  ({
    name: 'test-app',
    pages,
    ...(languageCodes
      ? {
          languages: {
            default: languageCodes[0],
            supported: languageCodes.map((code) => ({ code })),
          },
        }
      : {}),
  }) as App

const BILINGUAL = ['en', 'fr'] as const

describe('findDeclaredPage — direct pattern matching', () => {
  test('should match a static page path exactly', () => {
    // GIVEN: an app declaring one ordinary page
    const app = makeApp([makePage('/'), makePage('/manifesto')])

    // WHEN/THEN: the exact path resolves to that page
    expect(findDeclaredPage(app, '/manifesto')?.page.path).toBe('/manifesto')
  })

  test('should NOT match a static page path carrying a trailing slash', () => {
    // GIVEN: the same app
    const app = makeApp([makePage('/'), makePage('/manifesto')])

    // WHEN/THEN: `matchRoute` is raw string equality for a static pattern, so
    // `/manifesto/` resolves to nothing. This is precisely the gap the
    // trailing-slash normalizer closes — asserted here so a future change to
    // `route-matcher` that silently made static matching slash-tolerant would
    // surface as a failure rather than as a redirect that no longer fires.
    expect(findDeclaredPage(app, '/manifesto/')).toBeUndefined()
  })

  test('should match a page authored WITH a trailing slash at that exact URL', () => {
    // GIVEN: `PathSchema` permits authoring the slash, and someone's app does
    const app = makeApp([makePage('/'), makePage('/docs/')])

    // WHEN/THEN: the authored form is the address. Normalizing it would 301 an
    // author's own page into a 404.
    expect(findDeclaredPage(app, '/docs/')?.page.path).toBe('/docs/')
    expect(findDeclaredPage(app, '/docs')).toBeUndefined()
  })

  test('should extract route params from a dynamic segment', () => {
    // GIVEN: a collection page
    const app = makeApp([makePage('/blog/:slug')])

    // WHEN/THEN: the param is captured
    expect(findDeclaredPage(app, '/blog/hello')?.params).toEqual({ slug: 'hello' })
  })

  test('should return undefined for an app declaring no pages', () => {
    // GIVEN: a forms-only app
    const app = makeApp([])

    // WHEN/THEN: nothing resolves — the predicate must not throw on the empty
    // page list the routing layer will hand it on every request
    expect(findDeclaredPage(app, '/anything')).toBeUndefined()
  })
})

describe('findDeclaredPage — contentDir.index base path (DEC-055)', () => {
  const app = makeApp(
    [
      makePage('/en/docs/:slug', {
        contentDir: { directory: 'content/en', slugFrom: 'filename', index: 'introduction' },
      }),
    ],
    BILINGUAL
  )

  test('should resolve the collection BASE PATH to the index article', () => {
    // GIVEN: a collection declaring an index slug
    // WHEN: the base path is probed
    const match = findDeclaredPage(app, '/en/docs')

    // THEN: it resolves, with the trailing dynamic segment pre-filled and the
    // base-path PATTERN surfaced. `/en/docs/:slug` compiles to
    // `^/en/docs/([^/]+)$`, which the base path can never match — so only this
    // fallback makes `/en/docs` answerable, and without it the language
    // fallback would refuse to redirect `/docs` at all.
    expect(match?.params).toEqual({ slug: 'introduction' })
    expect(match?.indexBasePathPattern).toBe('/en/docs')
  })

  test('should still resolve a slugged article through the pattern', () => {
    // WHEN/THEN: the ordinary path keeps resolving via the pattern, with no
    // `indexBasePathPattern` (its SEO is synthesised at the slugged URL)
    const match = findDeclaredPage(app, '/en/docs/fields')
    expect(match?.params).toEqual({ slug: 'fields' })
    expect(match?.indexBasePathPattern).toBeUndefined()
  })
})

describe('resolvesToDeclaredPage — two-pass resolution', () => {
  test('should resolve a locale-agnostic page under a language prefix', () => {
    // GIVEN: a bilingual app declaring `/about` once, bare
    const app = makeApp([makePage('/'), makePage('/about')], BILINGUAL)

    // WHEN/THEN: both the bare path and every prefixed variant resolve —
    // `handleLanguagePageRoute` strips the prefix at request time, so a
    // direct-only predicate would wrongly call `/fr/about` unreachable
    expect(resolvesToDeclaredPage(app, '/about')).toBe(true)
    expect(resolvesToDeclaredPage(app, '/en/about')).toBe(true)
    expect(resolvesToDeclaredPage(app, '/fr/about')).toBe(true)
  })

  test('should resolve an explicitly locale-scoped page only under its own prefix', () => {
    // GIVEN: docs declared once per locale, mirroring a per-locale contentDir
    const app = makeApp([makePage('/'), makePage('/en/docs'), makePage('/fr/docs')], BILINGUAL)

    // WHEN/THEN: the prefixed twins resolve and the bare path does not. This is
    // the shape that forces the trailing-slash gate to be a DISJUNCTION: `/docs`
    // resolves to nothing, so a direct-only gate leaves `/docs/` a plain 404.
    expect(resolvesToDeclaredPage(app, '/en/docs')).toBe(true)
    expect(resolvesToDeclaredPage(app, '/fr/docs')).toBe(true)
    expect(resolvesToDeclaredPage(app, '/docs')).toBe(false)
  })

  test('should NOT strip a language-looking segment when the app declares no languages', () => {
    // GIVEN: a monolingual app with a page genuinely living at /fr/guide
    const app = makeApp([makePage('/fr/guide')])

    // WHEN/THEN: `/fr` is an ordinary path segment here, so `/guide` is a
    // different address and stays unresolvable. Stripping it would let the
    // canonicalizer invent locale behaviour for an app that declares none.
    expect(resolvesToDeclaredPage(app, '/fr/guide')).toBe(true)
    expect(resolvesToDeclaredPage(app, '/guide')).toBe(false)
  })

  test('should NOT resolve an unknown path under any pass', () => {
    // GIVEN: a bilingual app
    const app = makeApp([makePage('/'), makePage('/about')], BILINGUAL)

    // WHEN/THEN: a path declared nowhere stays unresolvable both bare and
    // prefixed — the gate that keeps `/nope/` and `/en/nope` honest 404s
    expect(resolvesToDeclaredPage(app, '/nope')).toBe(false)
    expect(resolvesToDeclaredPage(app, '/en/nope')).toBe(false)
  })

  test('should resolve a bare language root through the stripped homepage', () => {
    // GIVEN: a bilingual app whose homepage is declared once
    const app = makeApp([makePage('/')], BILINGUAL)

    // WHEN/THEN: `/en/` strips to `/`, which resolves. The trailing-slash
    // handler exempts this path earlier on the `segments.length === 1` test, so
    // this assertion documents that the predicate alone would NOT have saved it
    // — the carve-out is load-bearing, not redundant.
    expect(resolvesToDeclaredPage(app, '/en/')).toBe(true)
  })
})
