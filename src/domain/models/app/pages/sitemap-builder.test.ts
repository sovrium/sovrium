/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildCollectionRecordPath,
  buildSitemapIndexXml,
  chunkSitemapEntries,
  isNoindexPage,
  robotsDirectiveOf,
  resolveSitemapCollectionSource,
  isPageInSitemap,
  resolveSitemapChangefreq,
  resolveSitemapPriority,
} from './sitemap-builder'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const makePage = (overrides: Partial<Page>): Page =>
  ({
    name: 'p',
    path: '/',
    components: [],
    ...overrides,
  }) as Page

describe('resolveSitemapPriority', () => {
  test('prefers per-page sitemap.priority', () => {
    expect(resolveSitemapPriority(makePage({ sitemap: { priority: 0.8 } }))).toBe(0.8)
  })

  test('defaults to 0.5', () => {
    expect(resolveSitemapPriority(makePage({}))).toBe(0.5)
  })

  test('sitemap: false yields default', () => {
    expect(resolveSitemapPriority(makePage({ sitemap: false }))).toBe(0.5)
  })
})

describe('resolveSitemapChangefreq', () => {
  test('prefers per-page sitemap.changefreq', () => {
    expect(resolveSitemapChangefreq(makePage({ sitemap: { changefreq: 'daily' } }))).toBe('daily')
  })

  test('defaults to monthly', () => {
    expect(resolveSitemapChangefreq(makePage({}))).toBe('monthly')
  })
})

describe('isPageInSitemap', () => {
  test('includes a normal page', () => {
    expect(isPageInSitemap(makePage({ path: '/about' }))).toBe(true)
  })

  test('excludes meta.noindex pages', () => {
    expect(isPageInSitemap(makePage({ meta: { title: 't', noindex: true } }))).toBe(false)
  })

  test('excludes meta.robots noindex pages', () => {
    expect(isPageInSitemap(makePage({ meta: { title: 't', robots: 'noindex, nofollow' } }))).toBe(
      false
    )
  })

  test('excludes underscore-prefixed paths', () => {
    expect(isPageInSitemap(makePage({ path: '/_internal' }))).toBe(false)
  })

  test('excludes sitemap: false pages', () => {
    expect(isPageInSitemap(makePage({ sitemap: false }))).toBe(false)
  })
})

const appOf = (tables: readonly Record<string, unknown>[]): App =>
  ({ name: 'blog', tables }) as unknown as App

describe('resolveSitemapCollectionSource', () => {
  const page = makePage({
    path: '/blog/:slug',
    collection: { table: 'posts', slugField: 'slug' },
  })
  const fields = [
    { name: 'slug', type: 'single-line-text' },
    { name: 'updated_at', type: 'updated-at' },
  ]
  const publicPosts = appOf([{ name: 'posts', permissions: { read: 'all' }, fields }])

  test('lists a table open to everyone, with its updated-at field', () => {
    expect(resolveSitemapCollectionSource(page, publicPosts)).toEqual({
      table: 'posts',
      slugField: 'slug',
      updatedAtField: 'updated_at',
      filter: undefined,
    })
  })

  test('reads a literal compared with a checkbox as a boolean, as the page itself does', () => {
    const filtered = makePage({
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'published', operator: 'eq', value: 1 }],
      },
    })
    const app = appOf([
      {
        name: 'posts',
        permissions: { read: 'all' },
        fields: [...fields, { name: 'published', type: 'checkbox' }],
      },
    ])
    expect(resolveSitemapCollectionSource(filtered, app)?.filter).toEqual([
      { field: 'published', operator: 'eq', value: true },
    ])
  })

  test('compares a field holding several values as the page list does', () => {
    const filtered = makePage({
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [
          { field: 'topics', operator: 'neq', value: 'law' },
          { field: 'labels', operator: 'neq', value: 5 },
        ],
      },
    })
    const labels = {
      name: 'labels',
      type: 'relationship',
      relatedTable: 'labels',
      relationType: 'many-to-many',
    }
    const app = appOf([
      {
        name: 'posts',
        permissions: { read: 'all' },
        fields: [...fields, { name: 'topics', type: 'multi-select' }, labels],
      },
      { name: 'labels', permissions: { read: 'all' }, fields: [] },
    ])
    const [topics, links] = resolveSitemapCollectionSource(filtered, app)?.filter ?? []
    expect(topics).toMatchObject({
      field: 'topics',
      operator: 'holdsNoListMember',
      value: ['law'],
    })
    expect(links).toMatchObject({
      field: 'labels',
      operator: 'matchesLinkedRecords',
      value: { operator: 'notEquals', ids: ['5'] },
    })
  })

  test('refuses a table only signed-in users may read', () => {
    const app = appOf([{ name: 'posts', permissions: { read: 'authenticated' }, fields }])
    expect(resolveSitemapCollectionSource(page, app)).toBeUndefined()
  })

  test('refuses an address field signed-in people read, with sign-in and without', () => {
    const kept = {
      name: 'posts',
      permissions: { read: 'all', fields: [{ field: 'slug', read: 'authenticated' }] },
      fields,
    }
    const withoutSignIn = appOf([kept])
    const withSignIn = { ...withoutSignIn, auth: { strategies: [{ type: 'emailAndPassword' }] } }
    expect(resolveSitemapCollectionSource(page, withoutSignIn)).toBeUndefined()
    expect(resolveSitemapCollectionSource(page, withSignIn as unknown as App)).toBeUndefined()
  })

  test('refuses a table with no read permission', () => {
    expect(resolveSitemapCollectionSource(page, appOf([{ name: 'posts', fields }]))).toBeUndefined()
  })

  test('keeps a table open to everyone that declares a row-level read rule, for the fan-out to apply', () => {
    const rowLevel = appOf([
      {
        name: 'posts',
        permissions: { read: 'all' },
        rowLevelPermissions: { read: { when: { field: 'status', operator: 'eq', value: 'x' } } },
        fields,
      },
    ])
    expect(resolveSitemapCollectionSource(page, rowLevel)?.table).toBe('posts')
  })

  test('judges the table by the read its inheritance resolves to', () => {
    const open = { name: 'public_area', permissions: { read: 'all' }, fields }
    const inheritsOpen = appOf([
      open,
      { name: 'posts', permissions: { inherit: 'public_area' }, fields },
    ])
    expect(resolveSitemapCollectionSource(page, inheritsOpen)?.table).toBe('posts')
    const overridden = appOf([
      open,
      {
        name: 'posts',
        permissions: {
          inherit: 'public_area',
          read: 'all',
          override: { read: 'authenticated' },
        },
        fields,
      },
    ])
    expect(resolveSitemapCollectionSource(page, overridden)).toBeUndefined()
  })

  test('refuses a table whose address field an anonymous caller cannot read', () => {
    const adminOnlySlug = appOf([
      {
        name: 'posts',
        permissions: { read: 'all', fields: [{ field: 'slug', read: ['admin'] }] },
        fields,
      },
    ])
    expect(resolveSitemapCollectionSource(page, adminOnlySlug)).toBeUndefined()
  })

  test('keeps only the languages of a slug field map whose field an anonymous caller can read', () => {
    const bilingual = makePage({
      path: { fr: '/cas/:slug_fr', en: '/cases/:slug_en' },
      collection: { table: 'cases', slugField: { fr: 'slug_fr', en: 'slug_en' } },
    })
    const caseFields = [
      { name: 'slug_fr', type: 'single-line-text' },
      { name: 'slug_en', type: 'single-line-text' },
    ]
    const open = appOf([{ name: 'cases', permissions: { read: 'all' }, fields: caseFields }])
    expect(resolveSitemapCollectionSource(bilingual, open)?.slugField).toEqual({
      fr: 'slug_fr',
      en: 'slug_en',
    })
    const frenchHidden = appOf([
      {
        name: 'cases',
        permissions: { read: 'all', fields: [{ field: 'slug_fr', read: ['admin'] }] },
        fields: caseFields,
      },
    ])
    expect(resolveSitemapCollectionSource(bilingual, frenchHidden)?.slugField).toEqual({
      en: 'slug_en',
    })
  })

  test('refuses a page that is not a collection or is itself excluded', () => {
    expect(
      resolveSitemapCollectionSource(makePage({ path: '/about' }), publicPosts)
    ).toBeUndefined()
    expect(
      resolveSitemapCollectionSource({ ...page, sitemap: false } as Page, publicPosts)
    ).toBeUndefined()
  })
})

describe('buildCollectionRecordPath', () => {
  test('substitutes the slug into the template', () => {
    expect(buildCollectionRecordPath('/blog/:slug', 'pricing-change')).toBe('/blog/pricing-change')
  })

  test('leaves :lang for the language fan-out and encodes the slug', () => {
    expect(buildCollectionRecordPath('/:lang/blog/:slug', 'a b')).toBe('/:lang/blog/a%20b')
  })

  test('returns undefined without exactly one parameter or with an empty slug', () => {
    expect(buildCollectionRecordPath('/blog', 'x')).toBeUndefined()
    expect(buildCollectionRecordPath('/:a/:b', 'x')).toBeUndefined()
    expect(buildCollectionRecordPath('/blog/:slug', '')).toBeUndefined()
  })
})

describe('chunkSitemapEntries', () => {
  test('splits into documents of at most the given size', () => {
    expect(chunkSitemapEntries([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunkSitemapEntries([], 2)).toEqual([])
  })
})

describe('buildSitemapIndexXml', () => {
  test('names each child sitemap by absolute address', () => {
    const xml = buildSitemapIndexXml('https://example.com', 2)
    expect(xml).toContain('<sitemapindex')
    expect(xml).toContain('<loc>https://example.com/sitemap-1.xml</loc>')
    expect(xml).toContain('<loc>https://example.com/sitemap-2.xml</loc>')
  })
})

describe('isNoindexPage', () => {
  test('reads meta.noindex and a noindex robots directive', () => {
    expect(isNoindexPage(makePage({ meta: { noindex: true } } as Partial<Page>))).toBe(true)
    expect(
      isNoindexPage(makePage({ meta: { robots: 'noindex, nofollow' } } as Partial<Page>))
    ).toBe(true)
    expect(isNoindexPage(makePage({ meta: { robots: 'index' } } as Partial<Page>))).toBe(false)
    expect(isNoindexPage(makePage({}))).toBe(false)
  })
})

const withMeta = (meta: object): Page => makePage({ meta } as Partial<Page>)

describe('robotsDirectiveOf', () => {
  test('a page with neither key has no robots tag', () => {
    expect(robotsDirectiveOf(withMeta({}))).toBeUndefined()
  })

  test('noindex alone renders noindex', () => {
    expect(robotsDirectiveOf(withMeta({ noindex: true }))).toBe('noindex')
  })

  test('noindex is prepended to a robots string that does not say it', () => {
    expect(robotsDirectiveOf(withMeta({ noindex: true, robots: 'follow' }))).toBe('noindex, follow')
  })

  test('a robots string that already says noindex is rendered as written', () => {
    expect(robotsDirectiveOf(withMeta({ noindex: true, robots: 'noindex, nofollow' }))).toBe(
      'noindex, nofollow'
    )
    expect(robotsDirectiveOf(withMeta({ robots: 'noindex' }))).toBe('noindex')
  })

  test('a robots string on an indexable page is rendered as written', () => {
    expect(robotsDirectiveOf(withMeta({ robots: 'index, follow', noindex: false }))).toBe(
      'index, follow'
    )
  })
})
