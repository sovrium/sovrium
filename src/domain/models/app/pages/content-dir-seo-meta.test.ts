/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildContentDirSeoMeta,
  mergeContentDirOpenGraph,
  resolvePagePath,
} from './content-dir-seo-meta'
import type { Languages } from '@/domain/models/app/languages'

const BILINGUAL: Languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
}

describe('resolvePagePath', () => {
  test('substitutes a single dynamic segment', () => {
    expect(resolvePagePath('/docs/:slug', { slug: 'getting-started' })).toBe(
      '/docs/getting-started'
    )
  })

  test('substitutes a leading :lang plus :slug', () => {
    expect(resolvePagePath('/:lang/:slug', { lang: 'en', slug: 'getting-started' })).toBe(
      '/en/getting-started'
    )
  })

  test('leaves a segment unchanged when its param value is missing', () => {
    expect(resolvePagePath('/docs/:slug', {})).toBe('/docs/:slug')
  })

  test('passes a fully static path through untouched', () => {
    expect(resolvePagePath('/about', {})).toBe('/about')
  })
})

describe('buildContentDirSeoMeta canonical', () => {
  test('is path-relative when no base URL is configured', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'getting-started' },
      frontmatter: {},
      languages: undefined,
      baseUrl: undefined,
    })
    expect(meta.canonical).toBe('/docs/getting-started')
  })

  test('is absolute (trailing slash trimmed) when a base URL is configured', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'getting-started' },
      frontmatter: {},
      languages: undefined,
      baseUrl: 'https://example.com/',
    })
    expect(meta.canonical).toBe('https://example.com/docs/getting-started')
  })
})

describe('buildContentDirSeoMeta hreflang alternates', () => {
  test('emits one alternate per configured locale plus x-default for a :lang path', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/:lang/:slug',
      routeParams: { lang: 'en', slug: 'getting-started' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([
      { hreflang: 'en-US', href: '/en/getting-started' },
      { hreflang: 'fr-FR', href: '/fr/getting-started' },
      { hreflang: 'x-default', href: '/en/getting-started' },
    ])
  })

  test('names each language by its declared locale, as config pages and the sitemap do', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/:lang/:slug',
      routeParams: { lang: 'en', slug: 'x' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: undefined,
    })
    expect(meta.alternates.map((a) => a.hreflang)).toEqual(['en-US', 'fr-FR', 'x-default'])
  })

  test('falls back to the language code when a language declares no locale', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/en/:slug',
      routeParams: { slug: 'x' },
      frontmatter: {},
      languages: {
        default: 'en',
        supported: [
          { code: 'en', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'Français' },
        ],
      },
      baseUrl: undefined,
    })
    expect(meta.alternates.map((a) => a.hreflang)).toEqual(['en', 'fr-FR', 'x-default'])
  })

  test('is empty when the path has no language segment at all', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'x' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([])
  })

  test('swaps a hardcoded leading language segment per locale plus x-default', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/en/:slug',
      routeParams: { slug: 'introduction' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([
      { hreflang: 'en-US', href: '/en/introduction' },
      { hreflang: 'fr-FR', href: '/fr/introduction' },
      { hreflang: 'x-default', href: '/en/introduction' },
    ])
  })

  test('swaps a hardcoded leading language segment regardless of which locale is requested', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/fr/:slug',
      routeParams: { slug: 'introduction' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([
      { hreflang: 'en-US', href: '/en/introduction' },
      { hreflang: 'fr-FR', href: '/fr/introduction' },
      { hreflang: 'x-default', href: '/en/introduction' },
    ])
  })

  test('makes hardcoded-language alternates absolute when a base URL is configured', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/en/:slug',
      routeParams: { slug: 'introduction' },
      frontmatter: {},
      languages: BILINGUAL,
      baseUrl: 'https://docs.example.com/',
    })
    expect(meta.alternates).toEqual([
      { hreflang: 'en-US', href: 'https://docs.example.com/en/introduction' },
      { hreflang: 'fr-FR', href: 'https://docs.example.com/fr/introduction' },
      { hreflang: 'x-default', href: 'https://docs.example.com/en/introduction' },
    ])
  })

  test('is empty for a hardcoded-language path when the app declares a single language', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/en/:slug',
      routeParams: { slug: 'x' },
      frontmatter: {},
      languages: { default: 'en', supported: [{ code: 'en', locale: 'en-US', label: 'English' }] },
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([])
  })

  test('is empty when the app declares a single language', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/:lang/:slug',
      routeParams: { lang: 'en', slug: 'x' },
      frontmatter: {},
      languages: { default: 'en', supported: [{ code: 'en', locale: 'en-US', label: 'English' }] },
      baseUrl: undefined,
    })
    expect(meta.alternates).toEqual([])
  })
})

describe('buildContentDirSeoMeta open graph', () => {
  test('derives og title/description/image from frontmatter', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'x' },
      frontmatter: {
        title: 'Getting Started',
        description: 'Intro page',
        image: '/og/getting-started.png',
      },
      languages: undefined,
      baseUrl: undefined,
    })
    expect(meta.openGraph).toEqual({
      title: 'Getting Started',
      description: 'Intro page',
      image: '/og/getting-started.png',
      url: '/docs/x',
    })
  })

  test('gives the card the canonical address as its url', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'install' },
      frontmatter: { title: 'Install' },
      languages: undefined,
      baseUrl: 'https://acme.example',
    })
    expect(meta.openGraph?.url).toBe(meta.canonical)
    expect(meta.openGraph?.url).toBe('https://acme.example/docs/install')
  })

  test('accepts the ogImage / og:image frontmatter conventions for the image', () => {
    expect(
      buildContentDirSeoMeta({
        pattern: '/docs/:slug',
        routeParams: { slug: 'x' },
        frontmatter: { ogImage: '/a.png' },
        languages: undefined,
        baseUrl: undefined,
      }).openGraph
    ).toEqual({ image: '/a.png', url: '/docs/x' })

    expect(
      buildContentDirSeoMeta({
        pattern: '/docs/:slug',
        routeParams: { slug: 'x' },
        frontmatter: { 'og:image': '/b.png' },
        languages: undefined,
        baseUrl: undefined,
      }).openGraph
    ).toEqual({ image: '/b.png', url: '/docs/x' })
  })

  test('is undefined when frontmatter maps to no OG field', () => {
    const meta = buildContentDirSeoMeta({
      pattern: '/docs/:slug',
      routeParams: { slug: 'x' },
      frontmatter: { order: '1' },
      languages: undefined,
      baseUrl: undefined,
    })
    expect(meta.openGraph).toBeUndefined()
  })
})

describe('mergeContentDirOpenGraph', () => {
  test('returns the page-meta OG unchanged when there is nothing synthesised', () => {
    const pageOg = { title: 'Authored' }
    expect(mergeContentDirOpenGraph(pageOg, undefined)).toBe(pageOg)
  })

  test('fills gaps from the synthesised OG when page-meta is absent', () => {
    const seo = {
      canonical: '/docs/x',
      alternates: [],
      openGraph: { title: 'From Frontmatter', image: '/i.png' },
      structuredData: [],
    }
    expect(mergeContentDirOpenGraph(undefined, seo)).toEqual({
      title: 'From Frontmatter',
      image: '/i.png',
    })
  })

  test('lets explicit page-meta OG values win over the synthesised defaults', () => {
    const seo = {
      canonical: '/docs/x',
      alternates: [],
      openGraph: { title: 'From Frontmatter', description: 'Synth' },
      structuredData: [],
    }
    expect(mergeContentDirOpenGraph({ title: 'Authored' }, seo)).toEqual({
      title: 'Authored',
      description: 'Synth',
    })
  })
})
