/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveContentDirSlugFromRouteParams, resolveContentDirSlug } from './content-dir-slug'
import type { ContentDir } from '@/domain/models/app/pages/content-dir'

/**
 * Unit tests for `deriveContentDirSlugFromRouteParams` — the pure route-params →
 * slug derivation shared by the HTML markdown-page resolver and the per-page
 * `.md` export twin. The file-I/O consumers
 * (`readContentDirBodyForSlug`, the resolver's file read) are covered by the E2E
 * surface.
 */

const contentDir = (slugFrom: ContentDir['slugFrom']): ContentDir =>
  ({ directory: 'content/docs', slugFrom }) as ContentDir

describe('deriveContentDirSlugFromRouteParams', () => {
  test('filename mode: takes the first captured dynamic segment', () => {
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filename'), { slug: 'getting-started' })
    ).toBe('getting-started')
  })

  test('filepath mode: joins nested segments with `/`', () => {
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filepath'), { path: 'guides/setup' })
    ).toBe('guides/setup')
  })

  test('excludes the `:lang` prefix segment from slug derivation', () => {
    // A bilingual `/:lang/docs/:slug` route must map `/en/getting-started`
    // to the `getting-started` slug, NOT `en`.
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filename'), {
        lang: 'en',
        slug: 'getting-started',
      })
    ).toBe('getting-started')
  })

  test('filepath mode excludes `:lang` and joins the remaining segments', () => {
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filepath'), {
        lang: 'fr',
        path: 'guides/setup',
      })
    ).toBe('guides/setup')
  })

  test('returns undefined when no content-bearing segment is captured', () => {
    expect(deriveContentDirSlugFromRouteParams(contentDir('filename'), {})).toBeUndefined()
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filename'), { lang: 'en' })
    ).toBeUndefined()
  })

  test('returns undefined for an address that names no article', () => {
    expect(
      deriveContentDirSlugFromRouteParams(contentDir('filename'), { slug: '/getting-started' })
    ).toBeUndefined()
  })
})

describe('resolveContentDirSlug', () => {
  test('no content-bearing segment is the address of the collection itself', () => {
    expect(resolveContentDirSlug(contentDir('filename'), {})).toEqual({ kind: 'index' })
    expect(resolveContentDirSlug(contentDir('filepath'), { lang: 'en' })).toEqual({ kind: 'index' })
  })

  test.each([
    ['filename', 'glazing'],
    ['filename', 'season-2.5'],
    ['filename', '..glazing'],
    ['filepath', 'glazing'],
    ['filepath', 'kiln/loading'],
    ['filepath', 'kiln/season-2.5'],
  ] as const)('%s mode: %s names an article', (slugFrom, slug) => {
    expect(resolveContentDirSlug(contentDir(slugFrom), { slug })).toEqual({ kind: 'article', slug })
  })

  test.each(['.', '..', '../drafts/prices', './glazing', '/glazing', 'kiln/', 'kiln//loading'])(
    '%s names no article in either mode',
    (slug) => {
      expect(resolveContentDirSlug(contentDir('filename'), { slug }).kind).toBe('no-article')
      expect(resolveContentDirSlug(contentDir('filepath'), { slug }).kind).toBe('no-article')
    }
  )

  test('a segment that comes back to an article, or a backslash, names none', () => {
    for (const slug of ['kiln/../glazing', 'kiln/./loading', '..\\notes\\glazing', 'a\\b']) {
      expect(resolveContentDirSlug(contentDir('filepath'), { slug }).kind).toBe('no-article')
    }
  })

  test('filename mode: a slug holding a / names no article', () => {
    expect(resolveContentDirSlug(contentDir('filename'), { slug: 'kiln/loading' }).kind).toBe(
      'no-article'
    )
  })

  test('filepath mode judges the joined segments', () => {
    expect(
      resolveContentDirSlug(contentDir('filepath'), { section: 'kiln', page: 'loading' })
    ).toEqual({ kind: 'article', slug: 'kiln/loading' })
    expect(
      resolveContentDirSlug(contentDir('filepath'), { section: '..', page: 'loading' }).kind
    ).toBe('no-article')
  })
})
