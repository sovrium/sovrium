/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  buildMarkdownRssItems,
  buildRssFeedXml,
  buildRssFeedXmlFromItems,
  escapeXml,
  findRssPage,
  formatRfc822,
  listFeedPaths,
  parseMarkdownFeedSections,
  resolveRssChannelIdentity,
  resolveRssLimit,
} from './rss-feed-builder'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const minimalPage: Page = {
  id: '2',
  name: 'blog-post',
  path: '/blog/:slug',
  collection: { table: 'posts', slugField: 'slug' },
  rss: true,
  components: [{ type: 'text', element: 'h1', content: '$record.title' }],
} as unknown as Page

const minimalApp: App = {
  name: 'rss-blog-app',
  pages: [minimalPage],
} as unknown as App

// Mirrors the on-page anchor slugifier so link fragments match rendered ids.
const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')

describe('escapeXml', () => {
  test('escapes the five XML predefined entities', () => {
    expect(escapeXml('a & b < c > d "e" \'f\'')).toBe(
      'a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;'
    )
  })

  test('passes plain text through unchanged', () => {
    expect(escapeXml('hello world')).toBe('hello world')
  })
})

describe('formatRfc822', () => {
  test('formats ISO 8601 strings', () => {
    expect(formatRfc822('2025-01-15T10:00:00Z')).toBe('Wed, 15 Jan 2025 10:00:00 GMT')
  })

  test('returns undefined for unparseable values', () => {
    expect(formatRfc822('not-a-date')).toBeUndefined()
    expect(formatRfc822(null)).toBeUndefined()
    expect(formatRfc822(undefined)).toBeUndefined()
    expect(formatRfc822('')).toBeUndefined()
  })

  test('handles Date objects', () => {
    const date = new Date('2025-01-15T10:00:00Z')
    expect(formatRfc822(date)).toBe('Wed, 15 Jan 2025 10:00:00 GMT')
  })
})

describe('resolveRssLimit', () => {
  test('returns 20 by default for rss: true', () => {
    expect(resolveRssLimit(true)).toBe(20)
  })

  test('returns the configured limit for rss: { limit: N }', () => {
    expect(resolveRssLimit({ limit: 5 })).toBe(5)
    expect(resolveRssLimit({ limit: 50 })).toBe(50)
  })

  test('caps at 200 to prevent unbounded feeds', () => {
    expect(resolveRssLimit({ limit: 1000 })).toBe(200)
  })

  test('returns 20 for an empty config object', () => {
    expect(resolveRssLimit({})).toBe(20)
  })
})

describe('findRssPage', () => {
  test('returns the first page with rss: true', () => {
    expect(findRssPage(minimalApp)?.name).toBe('blog-post')
  })

  test('returns undefined when no page opts in', () => {
    const app = { ...minimalApp, pages: [{ ...minimalPage, rss: undefined }] } as unknown as App
    expect(findRssPage(app)).toBeUndefined()
  })

  test('skips pages with rss: false', () => {
    const app = { ...minimalApp, pages: [{ ...minimalPage, rss: false }] } as unknown as App
    expect(findRssPage(app)).toBeUndefined()
  })

  test('returns undefined when app has no pages', () => {
    const app = { name: 'no-pages-app' } as unknown as App
    expect(findRssPage(app)).toBeUndefined()
  })

  test('never builds the feed from a page behind a role list', () => {
    const gated = { ...minimalPage, name: 'drafts', access: ['admin', 'editor'] }
    const app = { ...minimalApp, pages: [gated] } as unknown as App
    expect(findRssPage(app)).toBeUndefined()
  })

  test('never builds the feed from a page that requires a session', () => {
    const gated = { ...minimalPage, access: { require: 'authenticated', redirectTo: '/login' } }
    const app = { ...minimalApp, pages: [gated] } as unknown as App
    expect(findRssPage(app)).toBeUndefined()
  })

  test('falls through a gated page to the first public page declaring rss', () => {
    const gated = { ...minimalPage, name: 'drafts', access: 'authenticated' }
    const open = { ...minimalPage, name: 'news', access: 'all' }
    const app = { ...minimalApp, pages: [gated, open] } as unknown as App
    expect(findRssPage(app)?.name).toBe('news')
  })

  test('finds the page publishing at an address it names, and only there', () => {
    const journal = { ...minimalPage, name: 'journal', rss: { path: '/journal/feed.xml' } }
    const app = { ...minimalApp, pages: [journal, minimalPage] } as unknown as App
    expect(findRssPage(app)?.name).toBe('blog-post')
    expect(findRssPage(app, '/journal/feed.xml')?.name).toBe('journal')
    expect(findRssPage(app, '/other/feed.xml')).toBeUndefined()
  })
})

describe('listFeedPaths', () => {
  test('lists /feed.xml first, then each named address once, gated pages included', () => {
    const journal = { ...minimalPage, name: 'journal', rss: { path: '/journal/feed.xml' } }
    const gated = {
      ...minimalPage,
      name: 'members',
      access: 'authenticated',
      rss: { path: '/members/feed.xml' },
    }
    const app = { ...minimalApp, pages: [journal, gated, minimalPage] } as unknown as App
    expect(listFeedPaths(app)).toEqual(['/feed.xml', '/journal/feed.xml', '/members/feed.xml'])
  })

  test('answers /feed.xml alone for an app with no feed', () => {
    expect(listFeedPaths({ name: 'no-pages-app' } as unknown as App)).toEqual(['/feed.xml'])
  })
})

describe('buildRssFeedXml', () => {
  test('emits an RSS 2.0 envelope with channel and atom:link self', () => {
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records: [],
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('<rss version="2.0"')
    expect(xml).toContain('<channel>')
    expect(xml).toContain('</rss>')
    expect(xml).toContain('xmlns:atom="http://www.w3.org/2005/Atom"')
    expect(xml).toContain('rel="self"')
    expect(xml).toContain('href="http://localhost:3000/feed.xml"')
  })

  test('names the address the page publishes at as the feed itself', () => {
    const journal = { ...minimalPage, rss: { path: '/journal/feed.xml' } } as unknown as Page
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: journal,
      records: [],
      baseUrl: 'http://localhost:3000/',
    })
    expect(xml).toContain('<atom:link href="http://localhost:3000/journal/feed.xml" rel="self"')
  })

  test('populates channel <title> with app.name', () => {
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records: [],
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<title>rss-blog-app</title>')
  })

  test('falls back to a generic description when app.description is unset', () => {
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records: [],
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<description>Application built with Sovrium</description>')
  })

  test('uses app.description when provided', () => {
    const app = { ...minimalApp, description: 'My Blog Description' } as unknown as App
    const xml = buildRssFeedXml({
      now: new Date(),
      app,
      page: minimalPage,
      records: [],
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<description>My Blog Description</description>')
  })

  test('renders one <item> per record with title/link/description/pubDate/guid', () => {
    const records = [
      {
        title: 'First Post',
        slug: 'first-post',
        excerpt: 'Hello world',
        published_at: '2025-01-15T10:00:00Z',
      },
    ]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<item>')
    expect(xml).toContain('<title>First Post</title>')
    expect(xml).toContain('<link>http://localhost:3000/blog/first-post</link>')
    expect(xml).toContain('<description>Hello world</description>')
    expect(xml).toContain('<pubDate>Wed, 15 Jan 2025 10:00:00 GMT</pubDate>')
    expect(xml).toContain('<guid isPermaLink="true">http://localhost:3000/blog/first-post</guid>')
  })

  test('caps items at the resolved rss limit', () => {
    const records = Array.from({ length: 30 }, (_, i) => ({
      title: `Post ${i}`,
      slug: `post-${i}`,
      excerpt: `Excerpt ${i}`,
      published_at: '2025-01-15T10:00:00Z',
    }))
    const limitedPage = { ...minimalPage, rss: { limit: 5 } } as unknown as Page
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: limitedPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    const itemCount = (xml.match(/<item>/g) ?? []).length
    expect(itemCount).toBe(5)
  })

  test('escapes XML-special characters in record fields', () => {
    const records = [
      {
        title: 'A & B <c>',
        slug: 'a-b',
        excerpt: 'quote "here"',
        published_at: '2025-01-15T10:00:00Z',
      },
    ]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<title>A &amp; B &lt;c&gt;</title>')
    expect(xml).toContain('<description>quote &quot;here&quot;</description>')
  })

  test('falls back to lastBuildDate when published_at is missing', () => {
    const records = [
      {
        title: 'No Date Post',
        slug: 'no-date',
        excerpt: 'Excerpt',
      },
    ]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<pubDate>')
    // pubDate falls back to channel build date — same Date used for <lastBuildDate>
  })

  test('truncates long body when no excerpt is present', () => {
    const longBody = 'x'.repeat(500)
    const records = [
      {
        title: 'Long Post',
        slug: 'long-post',
        body: longBody,
        published_at: '2025-01-15T10:00:00Z',
      },
    ]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    // Truncated to 280 + '...'
    expect(xml).toContain('xxx...')
    expect(xml).not.toContain('x'.repeat(300))
  })

  test('strips trailing slash from baseUrl', () => {
    const records = [{ title: 'Post', slug: 'post', published_at: '2025-01-15T10:00:00Z' }]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000/',
    })
    expect(xml).toContain('<link>http://localhost:3000/blog/post</link>')
    expect(xml).not.toContain('http://localhost:3000//')
  })

  test('falls back to slug when title field is missing', () => {
    const records = [{ slug: 'titleless', published_at: '2025-01-15T10:00:00Z' }]
    const xml = buildRssFeedXml({
      now: new Date(),
      app: minimalApp,
      page: minimalPage,
      records,
      baseUrl: 'http://localhost:3000',
    })
    expect(xml).toContain('<title>titleless</title>')
  })
})

describe('buildRssFeedXmlFromItems', () => {
  test('wraps pre-built items in the shared channel envelope', () => {
    const xml = buildRssFeedXmlFromItems({
      now: new Date(),
      app: minimalApp,
      baseUrl: 'http://localhost:3000',
      items: [
        {
          title: 'Hello',
          link: 'http://localhost:3000/changelog#hello',
          description: 'World',
          pubDate: 'Wed, 15 Jan 2025 10:00:00 GMT',
        },
      ],
    })
    expect(xml).toContain('<rss version="2.0"')
    expect(xml).toContain('<title>rss-blog-app</title>')
    expect(xml).toContain('<title>Hello</title>')
    expect(xml).toContain('<link>http://localhost:3000/changelog#hello</link>')
    expect(xml).toContain('<guid isPermaLink="true">http://localhost:3000/changelog#hello</guid>')
    expect(xml).toContain('<pubDate>Wed, 15 Jan 2025 10:00:00 GMT</pubDate>')
  })

  test('falls back to channel build date for items without pubDate', () => {
    const xml = buildRssFeedXmlFromItems({
      now: new Date(),
      app: minimalApp,
      baseUrl: 'http://localhost:3000',
      items: [{ title: 'No date', link: 'http://localhost:3000/x', description: 'd' }],
    })
    const pubDates = [...xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => m[1] ?? '')
    expect(pubDates).toHaveLength(1)
    expect(Number.isNaN(Date.parse(pubDates[0] ?? ''))).toBe(false)
  })

  test('escapes XML-special characters in item fields', () => {
    const xml = buildRssFeedXmlFromItems({
      now: new Date(),
      app: minimalApp,
      baseUrl: 'http://localhost:3000',
      items: [{ title: 'A & B <c>', link: 'http://localhost:3000/x', description: 'q "y"' }],
    })
    expect(xml).toContain('<title>A &amp; B &lt;c&gt;</title>')
    expect(xml).toContain('<description>q &quot;y&quot;</description>')
  })

  test('channelTitle/channelDescription overrides drive the channel identity', () => {
    const xml = buildRssFeedXmlFromItems({
      now: new Date(),
      app: minimalApp,
      baseUrl: 'http://localhost:3000',
      items: [{ title: 'Hello', link: 'http://localhost:3000/x', description: 'd' }],
      channelTitle: 'Release notes',
      channelDescription: 'Everything that shipped, newest first.',
    })
    expect(xml).toContain('<title>Release notes</title>')
    expect(xml).toContain('<description>Everything that shipped, newest first.</description>')
    // The app-level name/description must NOT appear as the channel identity.
    expect(xml).not.toContain('<title>rss-blog-app</title>')
  })

  test('escapes the channel overrides', () => {
    const xml = buildRssFeedXmlFromItems({
      now: new Date(),
      app: minimalApp,
      baseUrl: 'http://localhost:3000',
      items: [],
      channelTitle: 'A & B',
      channelDescription: '<x>',
    })
    expect(xml).toContain('<title>A &amp; B</title>')
    expect(xml).toContain('<description>&lt;x&gt;</description>')
  })
})

const pageWithMeta = (meta: Record<string, unknown> | undefined): Page =>
  ({ ...minimalPage, ...(meta !== undefined ? { meta } : {}) }) as unknown as Page

describe('resolveRssChannelIdentity', () => {
  test('prefers rss.title/description over a page meta that names one record', () => {
    const app = { name: 'field-notes' } as unknown as App
    const page = {
      ...pageWithMeta({ title: '$record.title · Field Notes', description: '$record.excerpt' }),
      rss: { title: 'Field Notes', description: 'Essays on software a small team owns.' },
    } as unknown as Page
    expect(resolveRssChannelIdentity(app, page)).toEqual({
      title: 'Field Notes',
      description: 'Essays on software a small team owns.',
    })
  })

  test('uses the page meta.title/description when present and safe', () => {
    const app = { name: 'app-name', description: 'app-desc' } as unknown as App
    const page = pageWithMeta({ title: 'Release notes', description: 'Newest first.' })
    expect(resolveRssChannelIdentity(app, page)).toEqual({
      title: 'Release notes',
      description: 'Newest first.',
    })
  })

  test('falls back to app.name/description when the page has no meta', () => {
    const app = { name: 'app-name', description: 'app-desc' } as unknown as App
    expect(resolveRssChannelIdentity(app, pageWithMeta(undefined))).toEqual({
      title: 'app-name',
      description: 'app-desc',
    })
  })

  test('falls back to the generic description when app.description is unset', () => {
    const app = { name: 'app-name' } as unknown as App
    expect(resolveRssChannelIdentity(app, pageWithMeta(undefined)).description).toBe(
      'Application built with Sovrium'
    )
  })

  test('ignores a $record.* meta token and falls back to the app fields', () => {
    const app = { name: 'app-name', description: 'app-desc' } as unknown as App
    const page = pageWithMeta({ title: '$record.title - My Blog', description: '$record.excerpt' })
    expect(resolveRssChannelIdentity(app, page)).toEqual({
      title: 'app-name',
      description: 'app-desc',
    })
  })

  test('resolves a $t: meta.title against app.languages.default', () => {
    const app = {
      name: 'app-name',
      languages: {
        default: 'en',
        translations: {
          en: { feedTitle: 'Changelog' },
          fr: { feedTitle: 'Journal des modifications' },
        },
      },
    } as unknown as App
    const page = pageWithMeta({ title: '$t:feedTitle' })
    expect(resolveRssChannelIdentity(app, page).title).toBe('Changelog')
  })

  test('ignores an empty-string meta.title', () => {
    const app = { name: 'app-name' } as unknown as App
    expect(resolveRssChannelIdentity(app, pageWithMeta({ title: '' })).title).toBe('app-name')
  })
})

describe('parseMarkdownFeedSections', () => {
  const CHANGELOG = [
    '# Release Notes',
    '',
    'Intro paragraph before the first section — ignored.',
    '',
    '## v2.0.0 — 5 June 2026',
    '',
    'Formula fields land here.',
    '',
    '## v1.0.0 — 15 April 2026',
    '',
    'The first stable release.',
    '',
  ].join('\n')

  test('splits on level-2 headings, ignoring pre-first-heading content', () => {
    const sections = parseMarkdownFeedSections(CHANGELOG)
    expect(sections).toHaveLength(2)
    expect(sections[0]?.heading).toBe('v2.0.0 — 5 June 2026')
    expect(sections[0]?.body).toBe('Formula fields land here.')
    expect(sections[1]?.heading).toBe('v1.0.0 — 15 April 2026')
    expect(sections[1]?.body).toBe('The first stable release.')
  })

  test('does not split on level-3 headings (they stay in the parent body)', () => {
    const source = '## Section\n\nBefore.\n\n### Sub heading\n\nAfter.'
    const sections = parseMarkdownFeedSections(source)
    expect(sections).toHaveLength(1)
    expect(sections[0]?.body).toContain('### Sub heading')
  })

  test('returns [] when the source has zero level-2 headings', () => {
    expect(parseMarkdownFeedSections('# Only a title\n\nBody text.')).toEqual([])
  })
})

describe('buildMarkdownRssItems', () => {
  const markdownPage = {
    id: '1',
    name: 'changelog',
    path: '/changelog',
    components: [],
    markdown: { file: 'release-notes.md' },
    rss: true,
  } as unknown as Page

  test('emits one item per section with anchor-slug deep links and parsed pubDate', () => {
    const sections = [
      { heading: 'v2.0.0 — 5 June 2026', body: 'Formula fields land here.' },
      { heading: 'v1.0.0 — 15 April 2026', body: 'The first stable release.' },
    ]
    const items = buildMarkdownRssItems({
      sections,
      page: markdownPage,
      baseUrl: 'http://localhost:3000',
      limit: 20,
      slugify,
    })
    expect(items).toHaveLength(2)
    expect(items[0]?.title).toBe('v2.0.0 — 5 June 2026')
    expect(items[0]?.link).toBe('http://localhost:3000/changelog#v200-5-june-2026')
    expect(items[0]?.description).toBe('Formula fields land here.')
    expect(items[0]?.pubDate).toBeDefined()
    expect(items[0]?.pubDate).toContain('2026')
    expect(/Jun/.test(items[0]?.pubDate ?? '')).toBe(true)
    expect(items[1]?.link).toBe('http://localhost:3000/changelog#v100-15-april-2026')
  })

  test('caps items at the given limit and strips markdown from descriptions', () => {
    const sections = [
      { heading: 'Newest', body: '**Bold** and `code` and [a link](http://x).' },
      { heading: 'Middle', body: 'Second.' },
      { heading: 'Oldest', body: 'Third.' },
    ]
    const items = buildMarkdownRssItems({
      sections,
      page: markdownPage,
      baseUrl: 'http://localhost:3000/',
      limit: 2,
      slugify,
    })
    expect(items).toHaveLength(2)
    // Markdown markers stripped, trailing slash on baseUrl normalised.
    expect(items[0]?.description).toBe('Bold and code and a link.')
    expect(items[0]?.link).toBe('http://localhost:3000/changelog#newest')
  })

  test('omits pubDate when the heading has no parseable trailing date', () => {
    const items = buildMarkdownRssItems({
      sections: [{ heading: 'Unreleased', body: 'No date here.' }],
      page: markdownPage,
      baseUrl: 'http://localhost:3000',
      limit: 20,
      slugify,
    })
    expect(items[0]?.pubDate).toBeUndefined()
  })
})

describe('buildMarkdownRssItems — heading dates', () => {
  const changelogPage = {
    id: '1',
    name: 'changelog',
    path: '/changelog',
    components: [],
    markdown: { file: 'changelog.md' },
    rss: true,
  } as unknown as Page

  const pubDateOf = (heading: string): string | undefined =>
    buildMarkdownRssItems({
      sections: [{ heading, body: 'Kiln schedules export to calendar files.' }],
      page: changelogPage,
      baseUrl: 'http://localhost:3000',
      limit: 20,
      slugify,
    })[0]?.pubDate

  const originalTimeZone = process.env['TZ']
  afterEach(() => {
    if (originalTimeZone === undefined) delete process.env['TZ']
    else process.env['TZ'] = originalTimeZone
  })

  test.each([
    ['after an em dash', 'v0.45.0 — 26 October 2026'],
    ['after an en dash', 'v0.45.0 – 26 October 2026'],
    ['after a spaced hyphen', 'v0.45.0 - 26 October 2026'],
    ['after a middle dot', 'v0.45.0 · 26 October 2026'],
    ['after a comma', 'v0.45.0, 26 October 2026'],
    ['inside parentheses', 'v0.45.0 (26 October 2026)'],
    ['as an ISO date after an em dash', 'v0.45.0 — 2026-10-26'],
    ['as an ISO date inside parentheses', 'v0.45.0 (2026-10-26)'],
    ['after a hyphenated version tag', 'v0.45.0-beta.1 — 26 October 2026'],
  ])('reads the date %s as that day at 00:00 UTC', (_shape, heading) => {
    process.env['TZ'] = 'UTC'
    expect(pubDateOf(heading)).toBe('Mon, 26 Oct 2026 00:00:00 GMT')
  })

  test.each(['Europe/Paris', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Auckland'])(
    'writes a heading date at 00:00 UTC when the server runs in %s',
    (timeZone) => {
      process.env['TZ'] = timeZone
      expect(pubDateOf('v0.41.0 - 22 October 2026')).toBe('Thu, 22 Oct 2026 00:00:00 GMT')
      expect(pubDateOf('v0.40.0 (2026-10-21)')).toBe('Wed, 21 Oct 2026 00:00:00 GMT')
    }
  )

  test.each([
    ['a heading with no date', 'Unreleased'],
    ['a version with no date', 'v0.46.0'],
    ['a dash followed by words, not a date', 'v0.46.0 — coming soon'],
  ])('omits pubDate for %s, so the channel build date is used', (_shape, heading) => {
    expect(pubDateOf(heading)).toBeUndefined()
  })
})
