/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchContentDirIndexBasePath } from './content-dir-index-match'
import type { Page } from '@/domain/models/app/pages'

/** Minimal `Page`-shaped factory — the matcher only reads `path` + `contentDir`. */
const page = (path: string, index?: string): Page =>
  ({
    path,
    ...(index !== undefined
      ? { contentDir: { directory: 'content/docs', slugFrom: 'filename', index } }
      : { contentDir: { directory: 'content/docs', slugFrom: 'filename' } }),
  }) as unknown as Page

describe('matchContentDirIndexBasePath', () => {
  test('resolves the base path of a nested index-bearing collection to its index slug', () => {
    const match = matchContentDirIndexBasePath([page('/docs/:slug', 'introduction')], '/docs')
    expect(match).toBeDefined()
    expect(match?.basePathPattern).toBe('/docs')
    expect(match?.indexSlug).toBe('introduction')
    expect(match?.routeParams).toEqual({ slug: 'introduction' })
  })

  test('resolves a language-prefixed base path, preserving the lang param', () => {
    const match = matchContentDirIndexBasePath(
      [page('/:lang/docs/:slug', 'introduction')],
      '/en/docs'
    )
    expect(match?.basePathPattern).toBe('/:lang/docs')
    expect(match?.indexSlug).toBe('introduction')
    expect(match?.routeParams).toEqual({ lang: 'en', slug: 'introduction' })
  })

  test('fills the trailing wildcard param name for a :path* collection', () => {
    const match = matchContentDirIndexBasePath([page('/docs/:path*', 'introduction')], '/docs')
    expect(match?.routeParams).toEqual({ path: 'introduction' })
  })

  test('normalizes a root-level index collection (/:slug) to the root base path', () => {
    const match = matchContentDirIndexBasePath([page('/:slug', 'introduction')], '/')
    expect(match?.basePathPattern).toBe('/')
    expect(match?.routeParams).toEqual({ slug: 'introduction' })
  })

  test('does NOT match the index article slugged URL (only the base path)', () => {
    expect(
      matchContentDirIndexBasePath([page('/docs/:slug', 'introduction')], '/docs/introduction')
    ).toBeUndefined()
  })

  test('does NOT match a collection page without an index', () => {
    expect(matchContentDirIndexBasePath([page('/docs/:slug')], '/docs')).toBeUndefined()
  })

  test('returns undefined for an unrelated path', () => {
    expect(
      matchContentDirIndexBasePath([page('/docs/:slug', 'introduction')], '/about')
    ).toBeUndefined()
  })

  test('returns the first matching index-bearing collection', () => {
    const match = matchContentDirIndexBasePath(
      [page('/blog/:slug'), page('/docs/:slug', 'introduction')],
      '/docs'
    )
    expect(match?.page.path).toBe('/docs/:slug')
  })
})
