/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { StructuredDataFieldSchema } from '@/domain/models/app/pages/meta/structured-data-synthesis'
import {
  buildContentDirStructuredData,
  parseStructuredDataConfig,
  withArticleLanguage,
} from './content-dir-structured-data'

/** Extract the BreadcrumbList `itemListElement` (the 2nd synthesised document). */
const breadcrumbItems = (docs: readonly Record<string, unknown>[]): Record<string, unknown>[] =>
  (docs[1] as Record<string, unknown>)['itemListElement'] as Record<string, unknown>[]

describe('parseStructuredDataConfig', () => {
  test('returns undefined for absent / non-object / disabled config', () => {
    expect(parseStructuredDataConfig(undefined)).toBeUndefined()
    expect(parseStructuredDataConfig(null)).toBeUndefined()
    expect(parseStructuredDataConfig('enabled')).toBeUndefined()
    expect(parseStructuredDataConfig([])).toBeUndefined()
    expect(parseStructuredDataConfig({})).toBeUndefined()
    expect(parseStructuredDataConfig({ enabled: false })).toBeUndefined()
  })

  test('defaults type to TechArticle and breadcrumbs to true', () => {
    expect(parseStructuredDataConfig({ enabled: true })).toEqual({
      enabled: true,
      type: 'TechArticle',
      breadcrumbs: true,
    })
  })

  test('honors explicit Article type, breadcrumbs:false and organization', () => {
    expect(
      parseStructuredDataConfig({
        enabled: true,
        type: 'Article',
        breadcrumbs: false,
        organization: 'Acme',
      })
    ).toEqual({
      enabled: true,
      type: 'Article',
      breadcrumbs: false,
      organization: 'Acme',
    })
  })

  test('never sees an unknown type: the schema refuses it before render', () => {
    const decode = Schema.decodeUnknownResult(StructuredDataFieldSchema)
    expect(Result.isFailure(decode({ enabled: true, type: 'BlogPosting' }))).toBe(true)
  })

  test('ignores authored JSON-LD passed under the older name', () => {
    expect(parseStructuredDataConfig({ '@type': 'Product', name: 'Widget' })).toBeUndefined()
  })
})

describe('buildContentDirStructuredData', () => {
  const frontmatter = { title: 'Getting Started', description: 'Intro', category: 'Intro' }

  test('returns empty array when config is undefined (off by default)', () => {
    expect(
      buildContentDirStructuredData({
        config: undefined,
        frontmatter,
        url: '/docs/getting-started',
        groupBy: undefined,
      })
    ).toEqual([])
  })

  test('synthesizes a TechArticle first then a BreadcrumbList', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: true },
      frontmatter,
      url: '/docs/getting-started',
      groupBy: 'category',
    })
    expect(docs).toHaveLength(2)
    const article = docs[0] as Record<string, unknown>
    expect(article['@context']).toBe('https://schema.org')
    expect(article['@type']).toBe('TechArticle')
    expect(article['headline']).toBe('Getting Started')
    expect(article['description']).toBe('Intro')
    const breadcrumb = docs[1] as Record<string, unknown>
    expect(breadcrumb['@type']).toBe('BreadcrumbList')
    const items = breadcrumb['itemListElement'] as Record<string, unknown>[]
    expect(items.map((i) => i['name'])).toContain('Intro')
    expect(items.map((i) => i['name'])).toContain('Getting Started')
  })

  test('omits BreadcrumbList when breadcrumbs:false', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: false },
      frontmatter,
      url: '/docs/getting-started',
      groupBy: 'category',
    })
    expect(docs).toHaveLength(1)
    expect((docs[0] as Record<string, unknown>)['@type']).toBe('TechArticle')
  })

  test('emits Article type when configured', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'Article', breadcrumbs: true },
      frontmatter,
      url: '/docs/getting-started',
      groupBy: undefined,
    })
    expect((docs[0] as Record<string, unknown>)['@type']).toBe('Article')
  })

  test('adds datePublished only when frontmatter carries a parseable date', () => {
    const withDate = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: false },
      frontmatter: { ...frontmatter, date: '2026-01-15' },
      url: '/docs/getting-started',
      groupBy: 'category',
    })
    expect((withDate[0] as Record<string, unknown>)['datePublished']).toContain('2026-01-15')

    const badDate = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: false },
      frontmatter: { ...frontmatter, date: 'not-a-date' },
      url: '/docs/getting-started',
      groupBy: 'category',
    })
    expect((badDate[0] as Record<string, unknown>)['datePublished']).toBeUndefined()
  })

  test('adds an Organization publisher when organization is set', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: false, organization: 'Acme' },
      frontmatter,
      url: '/docs/getting-started',
      groupBy: undefined,
    })
    expect((docs[0] as Record<string, unknown>)['publisher']).toEqual({
      '@type': 'Organization',
      name: 'Acme',
    })
  })

  test('breadcrumb degrades to root → page when no section frontmatter', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: true },
      frontmatter: { title: 'Lonely' },
      url: '/docs/lonely',
      groupBy: 'category',
    })
    const items = (docs[1] as Record<string, unknown>)['itemListElement'] as Record<
      string,
      unknown
    >[]
    expect(items).toHaveLength(2)
    expect(items[0]?.['name']).toBe('Home')
    expect(items[1]?.['name']).toBe('Lonely')
  })

  test('default root (no rootCrumb) is a nameless "Home" with no item', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: true },
      frontmatter: { title: 'Getting Started', section: 'Intro' },
      url: '/docs/getting-started',
      groupBy: 'section',
    })
    const items = (docs[1] as Record<string, unknown>)['itemListElement'] as Record<
      string,
      unknown
    >[]
    expect(items[0]).toEqual({ '@type': 'ListItem', position: 1, name: 'Home' })
    // the "Home" root carries no `item` (unlinked)
    expect(items[0]?.['item']).toBeUndefined()
  })
})

describe('buildContentDirStructuredData — rootCrumb override (docs-zone tab root)', () => {
  const config = { enabled: true, type: 'TechArticle', breadcrumbs: true } as const

  test('a rootCrumb replaces the "Home" root with the zone tab (name + linked item)', () => {
    const docs = buildContentDirStructuredData({
      config,
      // raw section `tables` differs from the tab label `Tables`, so it survives
      frontmatter: { title: 'Field Types', section: 'tables' },
      url: '/docs/field-types',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
    })
    const items = breadcrumbItems(docs)
    // position 1 is the zone tab, not "Home"
    expect(items[0]).toEqual({
      '@type': 'ListItem',
      position: 1,
      name: 'Tables',
      item: '/docs/tables-overview',
    })
    expect(items.map((i) => i['name'])).not.toContain('Home')
    // section (raw `tables`) is preserved between root and page
    expect(items.map((i) => i['name'])).toEqual(['Tables', 'tables', 'Field Types'])
    // last crumb is the current page (with its own item)
    expect(items.at(-1)).toEqual({
      '@type': 'ListItem',
      position: 3,
      name: 'Field Types',
      item: '/docs/field-types',
    })
  })

  test('self-link collapse: when rootCrumb.url equals the page url, the root is dropped (no position-1 item equal to the page item)', () => {
    // A single-file changelog collection: the zone's first (only) article IS the
    // current page, so the root crumb would self-link the page (edge case a).
    const docs = buildContentDirStructuredData({
      config,
      frontmatter: { title: 'Changelog', section: 'changelog' },
      url: '/en/changelog',
      groupBy: 'section',
      rootCrumb: { name: 'Changelog', url: '/en/changelog' },
    })
    const items = breadcrumbItems(docs)
    // the self-linking root is collapsed — the trail is section → page
    expect(items.map((i) => i['name'])).toEqual(['changelog', 'Changelog'])
    // positions renumber contiguously from 1 (no gap left by the dropped root)
    expect(items.map((i) => i['position'])).toEqual([1, 2])
    // exactly one crumb carries the page item, and it is NOT position 1
    const linkedToPage = items.filter((i) => i['item'] === '/en/changelog')
    expect(linkedToPage).toHaveLength(1)
    expect(linkedToPage[0]?.['position']).toBe(2)
  })

  test('section-redundancy collapse: when the section equals the tab name, the redundant middle crumb is dropped', () => {
    // A `section: Tables` page in the Tables zone — root "Tables" + section
    // "Tables" would read "Tables / Tables / <page>" (edge case b).
    const docs = buildContentDirStructuredData({
      config,
      frontmatter: { title: 'Field Types', section: 'Tables' },
      url: '/docs/field-types',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
    })
    const items = breadcrumbItems(docs)
    // no duplicated "Tables" — the section crumb is dropped, leaving root → page
    expect(items.map((i) => i['name'])).toEqual(['Tables', 'Field Types'])
    expect(items).toHaveLength(2)
    expect(items[0]?.['item']).toBe('/docs/tables-overview')
    expect(items.map((i) => i['position'])).toEqual([1, 2])
  })

  test('section-redundancy collapse compares the label the sidebar shows, not the raw value', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter: { title: 'Field Types', section: 'tables' },
      url: '/docs/field-types',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
      sections: {
        labels: { tables: 'Tables' },
        urls: { tables: '/docs/tables-overview' },
      },
    })
    const items = breadcrumbItems(docs)
    expect(items.map((i) => i['name'])).toEqual(['Tables', 'Field Types'])
    expect(items.map((i) => i['position'])).toEqual([1, 2])
  })

  test('a surviving section crumb that would repeat the root address keeps its name only', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter: { title: 'Field Types', section: 'tables' },
      url: '/docs/field-types',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
      sections: { urls: { tables: '/docs/tables-overview' } },
    })
    const items = breadcrumbItems(docs)
    expect(items.map((i) => i['name'])).toEqual(['Tables', 'tables', 'Field Types'])
    expect(items[1]).toEqual({ '@type': 'ListItem', position: 2, name: 'tables' })
  })

  test('a section crumb linking elsewhere than the root keeps its link', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter: { title: 'Field Types', section: 'fields' },
      url: '/docs/field-types',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
      sections: { urls: { fields: '/docs/fields-intro' } },
    })
    expect(breadcrumbItems(docs)[1]?.['item']).toBe('/docs/fields-intro')
  })

  test('rootCrumb has no effect when breadcrumbs are disabled (article-only output)', () => {
    const docs = buildContentDirStructuredData({
      config: { enabled: true, type: 'TechArticle', breadcrumbs: false },
      frontmatter: { title: 'X', section: 'tables' },
      url: '/docs/x',
      groupBy: 'section',
      rootCrumb: { name: 'Tables', url: '/docs/tables-overview' },
    })
    expect(docs).toHaveLength(1)
    expect((docs[0] as Record<string, unknown>)['@type']).toBe('TechArticle')
  })
})

describe('buildContentDirStructuredData — section crumb and article dates', () => {
  const config = { enabled: true, type: 'TechArticle', breadcrumbs: true } as const
  const frontmatter = { title: 'Getting Started', section: 'Guides', updated: '2026-07-11' }
  const sections = {
    labels: { Guides: 'Developer guides' },
    urls: { Guides: 'https://example.com/guides/overview' },
  }

  test('names the section by its sidebar label and links its first article', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter,
      url: 'https://example.com/guides/getting-started',
      groupBy: 'section',
      sections,
    })
    const section = breadcrumbItems(docs).find((item) => item['position'] === 2)
    expect(section?.['name']).toBe('Developer guides')
    expect(section?.['item']).toBe('https://example.com/guides/overview')
  })

  test('a section without a label or a link keeps its raw value and no item', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter,
      url: 'https://example.com/guides/getting-started',
      groupBy: 'section',
    })
    const section = breadcrumbItems(docs).find((item) => item['position'] === 2)
    expect(section?.['name']).toBe('Guides')
    expect(section?.['item']).toBeUndefined()
  })

  test('the section crumb never links to the page itself', () => {
    const docs = buildContentDirStructuredData({
      config,
      frontmatter,
      url: 'https://example.com/guides/overview',
      groupBy: 'section',
      sections,
    })
    const linked = breadcrumbItems(docs).filter(
      (item) => item['item'] === 'https://example.com/guides/overview'
    )
    expect(linked).toHaveLength(1)
    expect(linked[0]?.['name']).toBe('Getting Started')
  })

  test('dateModified comes from the updated frontmatter, as an ISO date', () => {
    const [article] = buildContentDirStructuredData({
      config,
      frontmatter,
      url: '/guides/getting-started',
      groupBy: 'section',
    })
    expect(String(article?.['dateModified'])).toMatch(/^2026-07-11T/)
    expect(article?.['datePublished']).toBeUndefined()
  })

  test('an unparseable updated value adds no dateModified', () => {
    const [article] = buildContentDirStructuredData({
      config,
      frontmatter: { ...frontmatter, updated: 'soon' },
      url: '/guides/getting-started',
      groupBy: 'section',
    })
    expect(article?.['dateModified']).toBeUndefined()
  })
})

describe('withArticleLanguage', () => {
  const docs = [
    { '@type': 'TechArticle', headline: 'A' },
    { '@type': 'BreadcrumbList', itemListElement: [] },
  ]

  test('stamps the served language on the article only', () => {
    const stamped = withArticleLanguage(docs, 'fr-FR')
    expect(stamped[0]?.['inLanguage']).toBe('fr-FR')
    expect(stamped[1]?.['inLanguage']).toBeUndefined()
  })

  test('an empty language leaves the documents unchanged', () => {
    expect(withArticleLanguage(docs, '')).toBe(docs)
  })
})
