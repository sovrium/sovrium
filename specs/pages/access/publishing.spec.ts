/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Publishing Workflow
 *
 * Source: docs/user-stories/as-developer/pages/access/publishing.md
 * User Story: US-PAGES-ACCESS-PUBLISHING
 *
 * Four surfaces (status, slug, category/tag, rss) in a single file. Each surface owns its own
 * schema and seed helpers, and one APP-PAGES-ACCESS-PUBLISHING-REGRESSION boots a fresh server per
 * surface and resets the public schema between surfaces (mirroring APP-BUCKETS-FILES-REGRESSION in
 * specs/buckets/core-operations).
 *
 * Conventions the surfaces rely on:
 *  - Field names use snake_case (`published_at`) per the engine's
 *    `^[a-z][a-z0-9_]*$` field-name pattern (FieldNameSchema).
 *  - The status collection page declares `filter: status eq published`,
 *    so drafts 404 at `/blog/:slug` for anonymous visitors.
 *  - `?preview=true` skips the `collection.filter` for admin/editor
 *    sessions so unpublished posts are viewable at their canonical URL
 *    for editorial preview.
 *  - PATCHing `status: 'published'` on a row that wasn't already
 *    published auto-fills `published_at` with the current ISO datetime
 *    when the body did not specify one.
 *  - The category/tag pages substitute `$record.name` into nested
 *    `dataSource.filter` via substituteRecordInComponent in
 *    src/presentation/render/resolve/record-substitution.ts.
 *  - RSS is exposed at `/feed.xml` for the first collection page with
 *    `rss !== false`. Channel <title>/<description> are driven by the rss
 *    page's `meta.title` / `meta.description` (with `$t:` resolved against
 *    `app.languages.default`), FALLING BACK to `app.name` / `app.description`
 *    when the page's meta carries a per-record `$record.*` token (meaningless
 *    for a feed shared across all readers) or the page has no meta
 *    (APP-PAGES-PUBLISHING-017/019 are the two fallback guards; 020/021 lock
 *    the meta-driven path). Default item limit is 20; `rss: { limit: N }`
 *    overrides (capped at 200 in the builder).
 *  - RSS can ALSO be sourced from a single `markdown: { file }` page that
 *    has NO `collection` (APP-PAGES-PUBLISHING-019). One `<item>` is emitted
 *    per level-2 (`## `) heading in the markdown file — the changelog/blog
 *    convention where each `## vX.Y.Z — date` section is a feed entry. The
 *    item <link>/<guid> deep-link to `${baseUrl}${page.path}#${headingSlug}`
 *    where `headingSlug` is the SAME slug the on-page anchor uses (the
 *    `slugify` in src/infrastructure/markdown/markdown-it-renderer.ts), the
 *    <title> is the heading text, <pubDate> is parsed from the trailing date
 *    phrase in the heading, and <description> is the section body as
 *    plain-text (via markdownToText).
 */

// ── Surface 1: Draft / Published Status ─────────────────────────────────────

const publishingSchema = {
  name: 'publishing-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published', 'archived'] },
        { name: 'published_at', type: 'datetime' },
      ],
      unique: [{ fields: ['slug'] }],
      // A public blog: in an app with auth, a signed-out reader sees a table's
      // rows on a page only when its `read` is `all`.
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'blog',
      path: '/blog',
      components: [
        {
          type: 'container',
          element: 'section',
          dataSource: {
            table: 'posts',
            filter: [{ field: 'status', operator: 'eq', value: 'published' }],
            sort: [{ field: 'published_at', direction: 'desc' }],
          },
          children: [{ type: 'text', element: 'h2', content: '$record.title' }],
        },
      ],
    },
    {
      id: '2',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', element: 'p', content: '$record.body' },
      ],
    },
  ],
} as const

const seedPublishingPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, status, published_at)
     VALUES
       ('Published Post Title', 'published-post-slug', 'Published body', 'published', '2025-01-15T10:00:00Z'),
       ('Draft Post Title', 'draft-post-slug', 'Draft body', 'draft', NULL),
       ('Re-Drafted Post Title', 're-drafted-post-slug', 'Re-drafted body', 'draft', '2024-12-01T10:00:00Z'),
       ('Pending Publish Post', 'pending-publish-post-slug', 'Awaiting publication', 'draft', NULL)`
  )
}

const findRecordIdBySlug = async (executeQuery: ExecuteQueryFn, slug: string): Promise<string> => {
  const result = await executeQuery(`SELECT id FROM "posts" WHERE slug = $1`, [slug])
  const id = result.rows[0]?.['id']
  if (id === undefined || id === null) {
    throw new Error(`Could not resolve record id for slug: ${slug}`)
  }
  return String(id)
}

// ── Surface 2: Slug Management ──────────────────────────────────────────────

const slugSchema = {
  name: 'slug-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

// ── Surface 3: Category & Tag Patterns ─────────────────────────────────────

const categorySchema = {
  name: 'category-app',
  tables: [
    {
      name: 'categories',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'description', type: 'single-line-text' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'tags',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
        { name: 'published_at', type: 'datetime' },
        { name: 'category', type: 'single-line-text' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '5',
      name: 'blog-category',
      path: '/blog/category/:slug',
      collection: { table: 'categories', slugField: 'slug' },
      meta: { title: '$record.name - Blog Categories', description: '$record.description' },
      components: [
        { type: 'text', element: 'h1', content: 'Category: $record.name' },
        {
          type: 'list',
          props: { id: 'category-posts-list' },
          dataSource: {
            table: 'posts',
            filter: [
              { field: 'status', operator: 'eq', value: 'published' },
              { field: 'category', operator: 'eq', value: '$record.name' },
            ],
            sort: [{ field: 'published_at', direction: 'desc' }],
            pagination: { pageSize: 10, style: 'numbered' },
          },
          children: [
            {
              type: 'text',
              element: 'h2',
              children: [
                {
                  type: 'link',
                  props: { href: '/blog/$record.slug' },
                  content: '$record.title',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: '6',
      name: 'blog-tag',
      path: '/blog/tag/:slug',
      collection: { table: 'tags', slugField: 'slug' },
      meta: { title: 'Tagged: $record.name' },
      components: [
        { type: 'text', element: 'h1', content: 'Tag: $record.name' },
        {
          type: 'list',
          props: { id: 'tag-posts-list' },
          dataSource: {
            table: 'posts',
            filter: [{ field: 'status', operator: 'eq', value: 'published' }],
            sort: [{ field: 'published_at', direction: 'desc' }],
            pagination: { pageSize: 10, style: 'numbered' },
          },
          children: [{ type: 'text', element: 'h2', content: '$record.title' }],
        },
      ],
    },
  ],
} as const

const seedCategoriesAndTags = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "categories" (name, slug, description) VALUES
       ('Technology', 'technology', 'Posts about software engineering and infrastructure'),
       ('Design', 'design', 'Posts about visual design and UX')`
  )
  await executeQuery(
    `INSERT INTO "tags" (name, slug) VALUES
       ('javascript', 'javascript'),
       ('rust', 'rust')`
  )
}

const seedCategoryPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, status, published_at, category) VALUES
       ('Tech Post 01', 'tech-post-01', 'Body 1', 'published', '2025-01-01T10:00:00Z', 'Technology'),
       ('Tech Post 02', 'tech-post-02', 'Body 2', 'published', '2025-01-02T10:00:00Z', 'Technology'),
       ('Tech Post 03', 'tech-post-03', 'Body 3', 'published', '2025-01-03T10:00:00Z', 'Technology'),
       ('Tech Post 04', 'tech-post-04', 'Body 4', 'published', '2025-01-04T10:00:00Z', 'Technology'),
       ('Tech Post 05', 'tech-post-05', 'Body 5', 'published', '2025-01-05T10:00:00Z', 'Technology'),
       ('Tech Post 06', 'tech-post-06', 'Body 6', 'published', '2025-01-06T10:00:00Z', 'Technology'),
       ('Tech Post 07', 'tech-post-07', 'Body 7', 'published', '2025-01-07T10:00:00Z', 'Technology'),
       ('Tech Post 08', 'tech-post-08', 'Body 8', 'published', '2025-01-08T10:00:00Z', 'Technology'),
       ('Tech Post 09', 'tech-post-09', 'Body 9', 'published', '2025-01-09T10:00:00Z', 'Technology'),
       ('Tech Post 10', 'tech-post-10', 'Body 10', 'published', '2025-01-10T10:00:00Z', 'Technology'),
       ('Tech Post 11', 'tech-post-11', 'Body 11', 'published', '2025-01-11T10:00:00Z', 'Technology'),
       ('Design Article', 'design-article', 'Design body', 'published', '2025-02-01T10:00:00Z', 'Design'),
       ('Hidden Tech Draft', 'hidden-tech-draft', 'Draft body', 'draft', NULL, 'Technology')`
  )
}

// ── Surface 4: RSS Feed Generation ─────────────────────────────────────────

const rssSchema = {
  name: 'rss-blog-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
        { name: 'excerpt', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
        { name: 'published_at', type: 'datetime' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '2',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      rss: true,
      meta: { title: '$record.title - My Blog', description: '$record.excerpt' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', element: 'p', content: '$record.body' },
      ],
    },
  ],
} as const

/**
 * The rss blog plus an about page with no feed of its own — the page
 * APP-PAGES-PUBLISHING-022 checks announces nothing.
 */
const rssWithAboutSchema = {
  ...rssSchema,
  pages: [
    ...rssSchema.pages,
    {
      id: '3',
      name: 'about',
      path: '/about',
      meta: { title: 'About the blog', description: 'Who writes here and why' },
      components: [{ type: 'text', element: 'h1', content: 'About the blog' }],
    },
  ],
} as const

/** A changelog dating its releases in seven heading shapes (APP-PAGES-PUBLISHING-040). */
const DATED_CHANGELOG = [
  '# Changelog',
  '## Unreleased',
  'Glaze recipes are being reworked.',
  '## v0.45.0 (26 October 2026)',
  'Kiln schedules export to calendar files.',
  '## v0.44.0 · 25 October 2026',
  'Batch weights are kept.',
  '## v0.43.0, 24 October 2026',
  'Cone charts print on one page.',
  '## v0.42.0 – 23 October 2026',
  'Studio bookings open a week ahead.',
  '## v0.41.0 - 22 October 2026',
  'Clay orders list their supplier.',
  '## v0.40.0 — 2026-10-21',
  'Firing logs record the peak temperature.',
  '## v0.39.0 — 20 October 2026',
  'The first public release.',
  '',
].join('\n')

const DATED_CHANGELOG_PUBDATES: ReadonlyArray<readonly [string, string]> = [
  ['v0.45.0 (26 October 2026)', 'Mon, 26 Oct 2026 00:00:00 GMT'],
  ['v0.44.0 · 25 October 2026', 'Sun, 25 Oct 2026 00:00:00 GMT'],
  ['v0.43.0, 24 October 2026', 'Sat, 24 Oct 2026 00:00:00 GMT'],
  ['v0.42.0 – 23 October 2026', 'Fri, 23 Oct 2026 00:00:00 GMT'],
  ['v0.41.0 - 22 October 2026', 'Thu, 22 Oct 2026 00:00:00 GMT'],
  ['v0.40.0 — 2026-10-21', 'Wed, 21 Oct 2026 00:00:00 GMT'],
  ['v0.39.0 — 20 October 2026', 'Tue, 20 Oct 2026 00:00:00 GMT'],
]

const seedRssPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, excerpt, status, published_at)
     VALUES
       ('Getting Started with Sovrium', 'getting-started-with-sovrium', 'Welcome aboard', 'Learn how to set up your first Sovrium application.', 'published', '2026-04-02T09:00:00Z'),
       ('Configuration Deep Dive', 'configuration-deep-dive', 'Config details', 'A comprehensive guide to Sovrium configuration.', 'published', '2026-03-31T14:30:00Z'),
       ('Best Practices', 'best-practices', 'Practice list', 'Architectural best practices for production apps.', 'published', '2026-03-15T10:00:00Z'),
       ('Draft Post Title', 'draft-post-slug', 'Draft body', 'A draft excerpt that should never appear in the feed.', 'draft', NULL)`
  )
}

const seedManyRssPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, excerpt, status, published_at)
     VALUES
       ('Post 1', 'post-1', 'Body 1', 'Excerpt 1', 'published', '2026-05-01T10:00:00Z'),
       ('Post 2', 'post-2', 'Body 2', 'Excerpt 2', 'published', '2026-04-28T10:00:00Z'),
       ('Post 3', 'post-3', 'Body 3', 'Excerpt 3', 'published', '2026-04-25T10:00:00Z'),
       ('Post 4', 'post-4', 'Body 4', 'Excerpt 4', 'published', '2026-04-22T10:00:00Z'),
       ('Post 5', 'post-5', 'Body 5', 'Excerpt 5', 'published', '2026-04-19T10:00:00Z'),
       ('Post 6', 'post-6', 'Body 6', 'Excerpt 6', 'published', '2026-04-16T10:00:00Z'),
       ('Post 7', 'post-7', 'Body 7', 'Excerpt 7', 'published', '2026-04-13T10:00:00Z')`
  )
}

// ── Surface 5: RSS Feed from a single markdown-file page ────────────────────
//
// The website's changelog is a single `markdown: { file }` page (no `tables`,
// no `collection`). This surface covers the markdown-source path: one `<item>` per level-2 (`## `)
// heading, deep-linked to the on-page anchor slug.
//
// `SOVRIUM_CONTENT_DIR` anchors the relative `markdown.file` at the fixtures
// content dir — the same wiring the changelog / docs-content specs use, and
// the same anchoring the live CLI performs (it points the content dir at the
// config-file directory). Without it the feed renderer cannot read the release
// notes file, so the item bodies would not resolve.
const RSS_MARKDOWN_CONTENT_DIR = resolve(process.cwd(), 'specs/fixtures/content/rss')
const RSS_MARKDOWN_ENV = { SOVRIUM_CONTENT_DIR: RSS_MARKDOWN_CONTENT_DIR }

// A pure content app: one markdown-file page at `/changelog`, no tables, no
// collection. `rss: true` opts the page into feed generation. The backing
// fixture `specs/fixtures/content/rss/release-notes.md` has exactly two `## `
// release sections (newest-first), so the feed must emit exactly two items.
const markdownRssSchema = {
  name: 'markdown-rss-app',
  description: 'Release notes syndicated from a single markdown file.',
  pages: [
    {
      id: '1',
      name: 'changelog',
      path: '/changelog',
      components: [],
      markdown: { file: 'release-notes.md' },
      rss: true,
    },
  ],
} as const

// ── Surface 6: RSS channel identity from the rss page's meta ────────────────
//
// The channel <title>/<description> must come from the rss page's `meta.title`/`meta.description`
// (with `$t:` resolved against `app.languages.default`), so a public feed announces its own
// identity rather than the generic app name/description. The fallback to `app.name`/
// `app.description` stays for the two guard cases (017 `$record`-token meta, 019
// no-meta). These schemas reuse the Surface 5 markdown-file feed path so the ONLY behaviour under
// test is the channel identity.
//
// The app `name`/`description` are DISTINCT from the page meta so a passing
// assertion proves the page meta beat the app-level fields.
const markdownRssMetaSchema = {
  name: 'markdown-rss-meta-app',
  description: 'Generic fallback description meta.description must override.',
  pages: [
    {
      id: '1',
      name: 'changelog',
      path: '/changelog',
      components: [],
      markdown: { file: 'release-notes.md' },
      rss: true,
      meta: {
        title: 'Release notes',
        description: 'Everything that shipped, newest first.',
      },
    },
  ],
} as const

// A `$t:`-keyed page meta.title. The feed is shared across all readers, so the
// token resolves against `app.languages.default` ('en') — NOT the French entry —
// yielding a stable channel <title> regardless of any reader's locale.
const markdownRssI18nSchema = {
  name: 'markdown-rss-i18n-app',
  description: 'App description the $t: meta.title must not fall back to.',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { feedTitle: 'Changelog' },
      fr: { feedTitle: 'Journal des modifications' },
    },
  },
  pages: [
    {
      id: '1',
      name: 'changelog',
      path: '/changelog',
      components: [],
      markdown: { file: 'release-notes.md' },
      rss: true,
      meta: { title: '$t:feedTitle' },
    },
  ],
} as const

// ── Surface 5: Feed access (APP-PAGES-PUBLISHING-023..025) ──────────────────
//
// A newsroom with a public `news` collection and an editorial `drafts`
// collection restricted to the `editor` role (and to admins), BOTH declaring
// `rss`. `/feed.xml` is one shared, publicly cacheable document, so it may only
// ever carry a collection an anonymous reader can open. Drafts is declared FIRST on purpose: the
// feed takes the first page declaring `rss` that an anonymous reader may open, not the first one
// declared.

const newsroomTables = [
  {
    name: 'news',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'slug', type: 'single-line-text' },
      { name: 'excerpt', type: 'single-line-text' },
      { name: 'published_at', type: 'datetime' },
    ],
    unique: [{ fields: ['slug'] }],
    // The public news a feed reader receives: open to a signed-out reader.
    permissions: { read: 'all' },
  },
  {
    name: 'drafts',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'slug', type: 'single-line-text' },
      { name: 'excerpt', type: 'single-line-text' },
      { name: 'published_at', type: 'datetime' },
    ],
    unique: [{ fields: ['slug'] }],
  },
] as const

const draftsDeskPage = {
  id: '1',
  name: 'draft-story',
  path: '/drafts/:slug',
  access: ['admin', 'editor'],
  collection: { table: 'drafts', slugField: 'slug' },
  rss: true,
  meta: { title: 'Editorial desk', description: 'Stories still being edited' },
  components: [{ type: 'text', element: 'h1', content: '$record.title' }],
} as const

const newsStoryPage = {
  id: '2',
  name: 'news-story',
  path: '/news/:slug',
  collection: { table: 'news', slugField: 'slug' },
  rss: true,
  meta: { title: 'Harbour Gazette', description: 'Local news from the harbour district' },
  components: [{ type: 'text', element: 'h1', content: '$record.title' }],
} as const

/** The editorial desk is the ONLY page declaring a feed. */
const editorialOnlyFeedSchema = {
  name: 'harbour-gazette',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'editor' }] },
  tables: newsroomTables,
  pages: [draftsDeskPage],
} as const

/** The editorial desk declares a feed first; the public news collection second. */
const newsroomFeedSchema = {
  name: 'harbour-gazette',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'editor' }] },
  tables: newsroomTables,
  pages: [draftsDeskPage, newsStoryPage],
} as const

const seedNewsroom = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "news" (title, slug, excerpt, published_at)
     VALUES
       ('Ferry timetable changes for the winter season', 'ferry-winter-timetable', 'Crossings drop to four a day from November.', '2026-09-20T08:00:00Z'),
       ('Harbour market reopens after renovation', 'harbour-market-reopens', 'Forty stalls return to the quay on Saturday.', '2026-09-18T07:30:00Z')`
  )
  await executeQuery(
    `INSERT INTO "drafts" (title, slug, excerpt, published_at)
     VALUES
       ('Mayor to resign before council vote', 'mayor-to-resign', 'Embargoed until the press conference on Friday.', '2026-09-24T09:00:00Z'),
       ('Shipyard layoffs confirmed by two sources', 'shipyard-layoffs', 'Unverified: waiting for the union statement.', '2026-09-23T16:00:00Z')`
  )
}

/**
 * Mirror of the on-page anchor slugifier in
 * `src/infrastructure/markdown/markdown-it-renderer.ts` (`slugify`, not
 * exported). The feed's per-item `#fragment` MUST equal the slug this produces
 * so a feed link deep-links to the exact `<h2 id="...">` release section. This local copy documents
 * the expected transform and keeps the assertion self-checking.
 */
const anchorSlug = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')

// ── Surface 6: The feed's own name (APP-PAGES-PUBLISHING-026) ────────────────

/**
 * The blog template's feed: one essay per page, each page titled after its
 * essay — "$record.title · Field Notes" — so the page title cannot name the
 * feed. Without a name of its own, `/feed.xml` would announce the app's slug, `field-notes`, as the
 * channel title. `rss.title` names the feed itself.
 */
const fieldNotesFeedSchema = {
  name: 'field-notes',
  description: 'A publication and the desk its editor runs it from.',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'excerpt', type: 'long-text' },
        { name: 'status', type: 'single-select', options: ['Draft', 'Published'] },
        { name: 'published_at', type: 'datetime' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'essay',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'Published' }],
      },
      rss: {
        limit: 20,
        title: 'Field Notes',
        description: 'Essays on building and running software a small team owns.',
      },
      meta: { lang: 'en-US', title: '$record.title · Field Notes', description: '$record.excerpt' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

const feedPage = (name: string) => ({
  name,
  path: `/${name}`,
  components: [],
  markdown: { file: `content/${name}.md` },
  rss: { path: `/${name}/feed.xml` },
})

/**
 * A changelog page whose file is a link: its feed is served when the link leads
 * to a file of the project, and answers 404, as with no file, when it leads to
 * a neighbouring folder.
 */
const expectLinkedChangelogFeedInsideProjectOnly = async (
  startServer: ServerFixtures['startServerWithSchema'],
  request: APIRequestContext
): Promise<void> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-rss-links-'))
  const projectDir = join(scratch, 'harbour-changelog')
  try {
    await mkdir(join(projectDir, 'content'), { recursive: true })
    await mkdir(join(scratch, 'neighbour'))
    await writeFile(
      join(projectDir, 'content', 'releases.md'),
      '# Changelog\n\n## Spring release\n\nThe quay has a new crane.\n',
      'utf-8'
    )
    await writeFile(
      join(scratch, 'neighbour', 'planning.md'),
      '# Planning\n\n## Autumn plan\n\nThe neighbour paints her hull.\n',
      'utf-8'
    )
    await symlink(
      join(projectDir, 'content', 'releases.md'),
      join(projectDir, 'content', 'changelog.md')
    )
    await symlink(
      join(scratch, 'neighbour', 'planning.md'),
      join(projectDir, 'content', 'planning.md')
    )
    await startServer(
      { name: 'harbour-changelog', pages: [feedPage('changelog'), feedPage('planning')] },
      { env: { SOVRIUM_CONTENT_DIR: projectDir } }
    )

    const inside = await request.get('/changelog/feed.xml')
    expect(inside.status()).toBe(200)
    expect(await inside.text()).toContain('Spring release')

    const outside = await request.get('/planning/feed.xml')
    expect(outside.status()).toBe(404)
    expect(await outside.text()).not.toContain('Autumn plan')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

// ── Surface 8: the feed of a contentDir page, and its canonical origin ─────
//
// A changelog served from a folder of articles at `/en/changelog/:slug`, whose
// `en` article is the index (served at `/en/changelog`). Its `## ` headings are
// the feed's items. Every item has to name an address that exists: the slug
// resolved, the index article at the bare path, the heading as the anchor. And
// every URL the feed writes is built on `BASE_URL` when the operator sets it,
// as the sitemap and robots.txt already are; the request's own origin is only
// the fallback.
const contentDirChangelogSchema = {
  name: 'release-log',
  description: 'What changed in each release.',
  pages: [
    {
      name: 'changelog-en',
      path: '/en/changelog/:slug',
      rss: true,
      meta: { lang: 'en-US', title: 'Changelog', description: 'What changed in each release.' },
      contentDir: {
        directory: 'specs/fixtures/content/rss-content-dir/changelog',
        slugFrom: 'filename' as const,
        include: '*.md',
        index: 'en',
        sort: { field: 'order', order: 'asc' as const },
      },
      // The feed reads its items from the index article
      markdown: { file: 'specs/fixtures/content/rss-content-dir/changelog/en.md' },
      components: [],
    },
  ],
} as const

/** Every `<link>` and `<guid>` value of a feed's items. */
const itemAddresses = (feed: string): readonly string[] =>
  [...feed.matchAll(/<item>[\s\S]*?<\/item>/g)].flatMap((item) =>
    [...item[0].matchAll(/<(?:link|guid)[^>]*>([^<]+)<\/(?:link|guid)>/g)].map(
      (match) => match[1] as string
    )
  )

test.describe('US-PAGES-ACCESS-PUBLISHING: Publishing Workflow', () => {
  // ── @spec tests: Draft / Published Status (Surface 1) ─────────────────────

  test(
    'APP-PAGES-PUBLISHING-001: collection page with filter: status eq published only serves published records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a blog with published and draft posts
      await startServerWithSchema(publishingSchema)
      await seedPublishingPosts(executeQuery)

      // WHEN: a visitor navigates to a published post's slug
      await page.goto('/blog/published-post-slug')

      // THEN: the published post content is rendered
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Published Post Title')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-002: draft records return 404 on collection page in production mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a blog post with status 'draft'
      await startServerWithSchema(publishingSchema)
      await seedPublishingPosts(executeQuery)

      // WHEN: an anonymous visitor tries to access the draft post's slug
      const response = await request.get('/blog/draft-post-slug')

      // THEN: the server returns 404 (draft posts are not publicly accessible)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-003: authenticated users with admin or editor role can view draft records via preview',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin user and a draft post in the database
      await startServerWithSchema(publishingSchema)
      await seedPublishingPosts(executeQuery)
      await createAuthenticatedAdmin()

      // WHEN: admin accesses a draft post via preview mode
      const response = await request.get('/blog/draft-post-slug?preview=true')

      // THEN: the draft content is rendered for the admin (200 + post body)
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toContain('Draft Post Title')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-004: published_at field stores the datetime when status first changed to published',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a post that exists in draft state (no published_at) and an
      //        authenticated admin who can update it
      await startServerWithSchema(publishingSchema)
      await seedPublishingPosts(executeQuery)
      await createAuthenticatedAdmin()
      const recordId = await findRecordIdBySlug(executeQuery, 'pending-publish-post-slug')

      // WHEN: the post status is changed to 'published' (no published_at
      //       in the body — the engine convention should fill it)
      const response = await request.patch(`/api/tables/posts/records/${recordId}`, {
        data: { fields: { status: 'published' } },
      })

      // THEN: the patch succeeds and `published_at` is auto-populated
      expect(response.status()).toBe(200)
      const body = await response.json()
      const publishedAt = body.fields?.published_at ?? body.published_at
      expect(publishedAt).toBeTruthy()
      // AND: the auto-filled timestamp must be a parseable ISO datetime
      expect(Number.isNaN(Date.parse(String(publishedAt)))).toBe(false)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-005: setting status back to draft removes the record from public listing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a previously published post that has been set back to draft
      //        (seeded as `re-drafted-post-slug` with status='draft')
      await startServerWithSchema(publishingSchema)
      await seedPublishingPosts(executeQuery)

      // WHEN: a visitor browses the blog listing
      await page.goto('/blog')

      // THEN: the re-drafted post does not appear in the listing —
      //       only published posts should show.
      await expect(page.getByText('Re-Drafted Post Title')).toBeHidden()
      await expect(page.getByText('Published Post Title')).toBeVisible()
    }
  )

  // ── @spec tests: Slug Management (Surface 2) ──────────────────────────────

  test(
    'APP-PAGES-PUBLISHING-006: slug is auto-generated from title in kebab-case (e.g., "My Post" -> "my-post")',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a posts table with slug field
      await startServerWithSchema(slugSchema)
      await createAuthenticatedAdmin()

      // WHEN: a new post is created with title "My First Blog Post"
      const response = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'My First Blog Post', body: 'Content here', status: 'draft' } },
      })

      // THEN: the slug is auto-generated as "my-first-blog-post"
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.fields.slug).toBe('my-first-blog-post')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-007: slug uniqueness enforced by table unique constraint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a post with slug "my-post" already exists
      await startServerWithSchema(slugSchema)
      await createAuthenticatedAdmin()
      await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'My Post', slug: 'my-post', body: 'First', status: 'draft' } },
      })

      // WHEN: another post is created with the same slug
      const response = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'My Post', slug: 'my-post', body: 'Second', status: 'draft' } },
      })

      // THEN: the insertion fails with a constraint violation
      expect(response.status()).toBe(409)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-008: slug format validated: lowercase, hyphens, no special characters',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a posts table
      await startServerWithSchema(slugSchema)
      await createAuthenticatedAdmin()

      // WHEN: a post is created with an invalid slug containing uppercase and special characters
      const response = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Test', slug: 'My Post!@#', body: 'Content', status: 'draft' } },
      })

      // THEN: the validation rejects the invalid slug format
      expect(response.status()).toBe(422)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-009: duplicate slug on insert returns constraint violation error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a post with slug "unique-post" exists
      await startServerWithSchema(slugSchema)
      await createAuthenticatedAdmin()
      await request.post('/api/tables/posts/records', {
        data: {
          fields: {
            title: 'Unique Post',
            slug: 'unique-post',
            body: 'Original',
            status: 'published',
          },
        },
      })

      // WHEN: inserting another record with the same slug
      const response = await request.post('/api/tables/posts/records', {
        data: {
          fields: { title: 'Duplicate', slug: 'unique-post', body: 'Copy', status: 'draft' },
        },
      })

      // THEN: a constraint violation error is returned. Match the canonical
      // 409 envelope established by API-TABLES-RECORDS-CREATE-004
      // (records-api/crud-operations/create-record.spec.ts) so duplicate-
      // slug rejections share the same wire shape as every other
      // duplicate-record rejection in the platform.
      expect(response.status()).toBe(409)
      const body = await response.json()
      expect(body.code).toBe('CONFLICT')
      expect(body.message).toBe('Resource already exists')
    }
  )

  // ── @spec tests: Category & Tag Patterns (Surface 3) ──────────────────────

  test(
    'APP-PAGES-PUBLISHING-010: category page uses collection on categories table with nested dataSource filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a categories table with a "Technology" category and posts in
      //        that category
      await startServerWithSchema(categorySchema)
      await seedCategoriesAndTags(executeQuery)
      await seedCategoryPosts(executeQuery)

      // WHEN: a visitor navigates to the Technology category page
      await page.goto('/blog/category/technology')

      // THEN: the page heading shows the substituted category name, the
      //       page <title> meta resolves per record, AND posts in the
      //       Technology category are listed (proving collection.slugField
      //       resolved + the nested dataSource.filter ran).
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Category: Technology')
      await expect(page).toHaveTitle('Technology - Blog Categories')
      await expect(page.getByRole('link', { name: 'Tech Post 11' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLISHING-011: nested dataSource.filter can reference parent $record.* for cross-table filtering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a category page with a nested dataSource filtering by
      //        category eq $record.name AND a "Design" post that should
      //        NOT appear on the Technology page
      await startServerWithSchema(categorySchema)
      await seedCategoriesAndTags(executeQuery)
      await seedCategoryPosts(executeQuery)

      // WHEN: visiting the "Technology" category page
      await page.goto('/blog/category/technology')

      // THEN: only Technology posts are listed; the Design post is filtered
      //       out by `category eq Technology` (substituted from $record.name)
      await expect(page.getByRole('link', { name: 'Tech Post 11' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Design Article' })).toHaveCount(0)
      // AND: the draft Technology post is filtered out by `status eq published`
      await expect(page.getByRole('link', { name: 'Hidden Tech Draft' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-012: tag listing page follows same pattern with tags table collection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a tags table with a "javascript" tag
      await startServerWithSchema(categorySchema)
      await seedCategoriesAndTags(executeQuery)
      await seedCategoryPosts(executeQuery)

      // WHEN: a visitor navigates to the tag page
      await page.goto('/blog/tag/javascript')

      // THEN: the tag page renders the substituted tag name in heading and
      //       <title> meta — proving tags table is a valid collection source
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tag: javascript')
      await expect(page).toHaveTitle('Tagged: javascript')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-013: category and tag pages support pagination on filtered post lists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a Technology category with 11 published posts (exceeding the
      //        pageSize of 10) so a second page exists
      await startServerWithSchema(categorySchema)
      await seedCategoriesAndTags(executeQuery)
      await seedCategoryPosts(executeQuery)

      // WHEN: a visitor views the category page
      await page.goto('/blog/category/technology')

      // THEN: numbered pagination controls render with both page 1 and
      //       page 2 buttons (numbered style, same renderer as B-2 collection
      //       listing — see special-components.tsx renderNumberedPaginationUI)
      const pagination = page.getByRole('navigation', { name: 'pagination' })
      await expect(pagination).toBeVisible()
      await expect(pagination.getByRole('link', { name: '1', exact: true })).toBeVisible()
      await expect(pagination.getByRole('link', { name: '2', exact: true })).toBeVisible()
    }
  )

  // ── @spec tests: RSS Feed Generation (Surface 4) ──────────────────────────

  test(
    'APP-PAGES-PUBLISHING-014: rss: true on collection page generates a /feed.xml endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a collection page with rss: true and at least one published post
      await startServerWithSchema(rssSchema)
      await seedRssPosts(executeQuery)

      // WHEN: a request is made to /feed.xml
      const response = await request.get('/feed.xml')

      // THEN: a valid RSS XML response is returned
      expect(response.status()).toBe(200)
      const contentType = response.headers()['content-type']
      expect(contentType).toContain('xml')
      const body = await response.text()
      expect(body).toContain('<rss')
      expect(body).toContain('<channel>')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-015: RSS feed includes title, description, link, pubDate per item from record fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: published posts exist with title, excerpt, slug, and published_at
      await startServerWithSchema(rssSchema)
      await seedRssPosts(executeQuery)

      // WHEN: the RSS feed is requested
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: each item includes title, description, link, and pubDate
      expect(body).toContain('<item>')
      expect(body).toContain('<title>Getting Started with Sovrium</title>')
      expect(body).toContain(
        '<description>Learn how to set up your first Sovrium application.</description>'
      )
      expect(body).toContain('<link>')
      expect(body).toContain('/blog/getting-started-with-sovrium')
      expect(body).toContain('<pubDate>')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-016: RSS feed respects the collection published-only filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a server with published and draft posts, and rss: true on collection
      await startServerWithSchema(rssSchema)
      await seedRssPosts(executeQuery)

      // WHEN: the user requests /feed.xml
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: only published posts appear in the feed (draft posts excluded)
      expect(body).not.toContain('Draft Post Title')
      // Sanity: published posts ARE present
      expect(body).toContain('Getting Started with Sovrium')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-017: RSS <channel> is populated from app name and description metadata',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an app with name and description
      await startServerWithSchema(rssSchema)
      await seedRssPosts(executeQuery)

      // WHEN: the RSS feed is requested
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: the channel title and description are populated from app metadata
      expect(body).toContain('<title>')
      expect(body).toContain('rss-blog-app')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-018: rss.limit controls the maximum number of items in the feed (default: 20)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a collection page with rss: { limit: 5 } and 7 published posts
      await startServerWithSchema({
        ...rssSchema,
        pages: [
          {
            ...rssSchema.pages[0],
            rss: { limit: 5 },
          },
        ],
      })
      await seedManyRssPosts(executeQuery)

      // WHEN: the RSS feed is requested with more than 5 published posts
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: at most 5 items are included in the feed
      const itemCount = (body.match(/<item>/g) || []).length
      expect(itemCount).toBeLessThanOrEqual(5)
      // AND: it actually emits items (not zero — confirms the limit is the cap)
      expect(itemCount).toBe(5)
    }
  )

  // ── @spec test: RSS Feed from a single markdown-file page (Surface 5) ──────
  //
  // The RSS renderer sources feed items from a `markdown: { file }` page's
  // level-2 headings: one <item> per `## ` section, deep-linked to the on-page anchor slug.
  test(
    'APP-PAGES-PUBLISHING-019: rss on a single markdown-file page emits one feed item per level-2 heading, deep-linked to the on-page anchor slug',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a pure content app — one `markdown: { file }` page at
      //        `/changelog` with `rss: true`, NO tables and NO collection. The
      //        fixture markdown has two `## ` release sections (newest first):
      //        "v2.0.0 — 5 June 2026" and "v1.0.0 — 15 April 2026".
      await startServerWithSchema(markdownRssSchema, { env: RSS_MARKDOWN_ENV })

      const newestHeading = 'v2.0.0 — 5 June 2026'
      const olderHeading = 'v1.0.0 — 15 April 2026'
      // Slugs computed the SAME way the on-page anchor id is (`slugify`), so the
      // feed link and the `<h2 id=...>` on the rendered page agree.
      const newestSlug = anchorSlug(newestHeading) // → v200-5-june-2026
      const olderSlug = anchorSlug(olderHeading) // → v100-15-april-2026

      // WHEN: the RSS feed is requested
      const response = await request.get('/feed.xml')

      // THEN: a valid RSS 2.0 document is returned.
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('xml')
      const body = await response.text()
      expect(body).toContain('<rss')
      expect(body).toContain('version="2.0"')
      expect(body).toContain('<channel>')
      // AND: the channel is populated from app metadata (shared across readers).
      expect(body).toContain('markdown-rss-app')

      // AND: exactly one <item> per `## ` heading — two sections → two items.
      const itemCount = (body.match(/<item>/g) || []).length
      expect(itemCount).toBe(2)

      // AND: each item's <title> is the heading text verbatim.
      expect(body).toContain(`<title>${newestHeading}</title>`)
      expect(body).toContain(`<title>${olderHeading}</title>`)

      // AND: each item's <link> deep-links to the page path + the on-page anchor
      //      slug (`${baseUrl}/changelog#<headingSlug>`), so the feed link jumps
      //      to the exact release section.
      expect(body).toContain(`/changelog#${newestSlug}`)
      expect(body).toContain(`/changelog#${olderSlug}`)
      // AND: <guid isPermaLink="true"> mirrors the item link.
      expect(body).toContain('<guid isPermaLink="true">')

      // AND: each item's <description> is the section body as plain text
      //      (markdownToText — decorative markers stripped).
      expect(body).toContain('Formula fields and cross-dialect numeric coercion')
      expect(body).toContain('first stable release ships tables')

      // AND: each item carries a parseable <pubDate>, parsed from the trailing
      //      date phrase in its heading (bonus: the newest resolves to June 2026).
      const pubDates = [...body.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => m[1] ?? '')
      expect(pubDates.length).toBeGreaterThanOrEqual(2)
      for (const value of pubDates) {
        expect(Number.isNaN(Date.parse(value))).toBe(false)
      }
      const newestPubDate = pubDates.find((value) => value.includes('2026') && /Jun/.test(value))
      expect(newestPubDate).toBeTruthy()
    }
  )

  // ── @spec tests: RSS channel identity from meta (Surface 6) ───────────────
  //
  // The rss page's `meta.title`/`meta.description` drive the channel identity (with `$t:`
  // resolved against `app.languages.default`), with two FALLBACK guards:
  //   • APP-PAGES-PUBLISHING-017 — meta.title `'$record.title - My Blog'` carries
  //     a per-record `$record.` token (meaningless for a shared feed) → channel
  //     falls back to app.name ('rss-blog-app').           ($record → fallback)
  //   • APP-PAGES-PUBLISHING-019 — the markdown page has NO meta → channel falls
  //     back to app.name ('markdown-rss-app').               (no-meta → fallback)
  test(
    'APP-PAGES-PUBLISHING-020: rss page meta.title/description drive the feed <channel> identity (not the app name/description)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a single markdown-file rss page that DECLARES meta.title /
      //        meta.description, on an app whose name/description are DISTINCT
      //        from that meta (so a match proves the meta won).
      await startServerWithSchema(markdownRssMetaSchema, { env: RSS_MARKDOWN_ENV })

      // WHEN: the RSS feed is requested
      const response = await request.get('/feed.xml')

      // THEN: the channel identity comes from the page meta, NOT the app fields.
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('<title>Release notes</title>')
      expect(body).toContain('<description>Everything that shipped, newest first.</description>')
      // AND: the generic app-level fallbacks do NOT appear as the channel identity.
      expect(body).not.toContain('<title>markdown-rss-meta-app</title>')
      expect(body).not.toContain(
        '<description>Generic fallback description meta.description must override.</description>'
      )
    }
  )

  test(
    'APP-PAGES-PUBLISHING-021: a $t:-keyed page meta.title resolves to the default-locale value in the feed <channel>',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a bilingual app (default 'en') whose rss page meta.title is a
      //        `$t:feedTitle` token — 'Changelog' (en) / 'Journal des
      //        modifications' (fr). The feed is shared, so the token resolves
      //        against `app.languages.default` ('en').
      await startServerWithSchema(markdownRssI18nSchema, { env: RSS_MARKDOWN_ENV })

      // WHEN: the RSS feed is requested
      const response = await request.get('/feed.xml')

      // THEN: the channel <title> is the default-locale ('en') resolution, never
      //       the raw token nor the French value.
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('<title>Changelog</title>')
      expect(body).not.toContain('$t:feedTitle')
      expect(body).not.toContain('Journal des modifications')
    }
  )

  // ── @spec test: heading-date shapes of a markdown-file feed ──────────────
  //
  // A changelog heading names its day in many shapes; the feed reads it
  // wherever it stands and writes it at 00:00 UTC. The server is spawned so
  // its time zone can be set; two zones on either side of UTC must print the
  // same dates.
  test(
    'APP-PAGES-PUBLISHING-040: a markdown-file feed reads each heading date wherever it stands and writes it as that day at 00:00 UTC, whatever the server time zone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a changelog whose release headings write their date in seven
      //        shapes, under an "Unreleased" heading that carries no date
      const contentRoot = await mkdtemp(join(tmpdir(), 'sovrium-rss-dates-'))
      await writeFile(join(contentRoot, 'changelog.md'), DATED_CHANGELOG, 'utf-8')
      try {
        for (const timeZone of ['Europe/Paris', 'America/Los_Angeles']) {
          // WHEN: the server runs in that time zone and the feed is requested
          await startServerWithSchema(
            {
              name: 'atelier-changelog',
              pages: [
                {
                  id: '1',
                  name: 'changelog',
                  path: '/changelog',
                  components: [],
                  markdown: { file: 'changelog.md' },
                  rss: { limit: 20 },
                },
              ],
            },
            { mode: 'spawn', env: { SOVRIUM_CONTENT_DIR: contentRoot, TZ: timeZone } }
          )
          const response = await request.get('/feed.xml')
          expect(response.status(), timeZone).toBe(200)
          const body = await response.text()
          const items = [...body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1] ?? '')
          const pubDateOf = (heading: string): string | undefined => {
            const item = items.find((candidate) => candidate.includes(`<title>${heading}</title>`))
            return item === undefined ? undefined : /<pubDate>([^<]+)<\/pubDate>/.exec(item)?.[1]
          }

          // THEN: every dated heading's item carries that day at 00:00 UTC
          for (const [heading, pubDate] of DATED_CHANGELOG_PUBDATES) {
            expect(pubDateOf(heading), `${heading} (${timeZone})`).toBe(pubDate)
          }

          // AND: the heading with no date carries the channel build date
          const lastBuildDate = /<lastBuildDate>([^<]+)<\/lastBuildDate>/.exec(body)?.[1]
          expect(lastBuildDate, timeZone).toBeDefined()
          expect(pubDateOf('Unreleased'), timeZone).toBe(lastBuildDate)
        }
      } finally {
        await rm(contentRoot, { recursive: true, force: true })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-ACCESS-PUBLISHING-REGRESSION: full publishing workflow across status/slug/category/rss surfaces',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // Cycles through four distinct server processes (status, slug,
      // category, rss). Mirrors APP-BUCKETS-FILES-REGRESSION's reset pattern
      // so auth/session state and table schemas from a prior surface do
      // not leak into the next.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Surface 1: Draft / Published Status ────────────────────────────

      await test.step('APP-PAGES-PUBLISHING-001: published posts are served at canonical URL', async () => {
        await resetPublicSchema()
        await startServerWithSchema(publishingSchema)
        await seedPublishingPosts(executeQuery)
        await page.goto('/blog/published-post-slug')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Published Post Title')
      })

      await test.step('APP-PAGES-PUBLISHING-002: anonymous draft access returns 404', async () => {
        // Make sure no admin session lingers from a prior step or test run
        // — APP-PAGES-PUBLISHING-002 asserts the anonymous-visitor path.
        await signOut()
        const response = await request.get('/blog/draft-post-slug')
        expect(response.status()).toBe(404)
      })

      await test.step('APP-PAGES-PUBLISHING-003: admin can preview drafts via ?preview=true', async () => {
        await createAuthenticatedAdmin()
        const response = await request.get('/blog/draft-post-slug?preview=true')
        expect(response.status()).toBe(200)
        expect(await response.text()).toContain('Draft Post Title')
      })

      await test.step('APP-PAGES-PUBLISHING-004: published_at auto-fills when status flips to published', async () => {
        const recordId = await findRecordIdBySlug(executeQuery, 'pending-publish-post-slug')
        const response = await request.patch(`/api/tables/posts/records/${recordId}`, {
          data: { fields: { status: 'published' } },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const publishedAt = body.fields?.published_at ?? body.published_at
        expect(publishedAt).toBeTruthy()
        expect(Number.isNaN(Date.parse(String(publishedAt)))).toBe(false)
      })

      await test.step('APP-PAGES-PUBLISHING-005: re-drafted post is removed from public listing', async () => {
        await page.goto('/blog')
        await expect(page.getByText('Re-Drafted Post Title')).toBeHidden()
        await expect(page.getByText('Published Post Title')).toBeVisible()
      })

      // ── Surface 2: Slug Management ─────────────────────────────────────

      await test.step('APP-PAGES-PUBLISHING-006: slug auto-generated from title (kebab-case)', async () => {
        await resetPublicSchema()
        await startServerWithSchema(slugSchema)
        await createAuthenticatedAdmin()
        const response = await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'My First Blog Post', body: 'Content', status: 'draft' } },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()
        expect(body.fields.slug).toBe('my-first-blog-post')
      })

      await test.step('APP-PAGES-PUBLISHING-007: slug uniqueness enforced by unique constraint', async () => {
        await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Post A', slug: 'shared-slug', body: 'A', status: 'draft' } },
        })
        const response = await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Post B', slug: 'shared-slug', body: 'B', status: 'draft' } },
        })
        expect(response.status()).toBe(409)
      })

      await test.step('APP-PAGES-PUBLISHING-008: slug format validation rejects invalid chars', async () => {
        const response = await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Test', slug: 'My Post!@#', body: 'Content', status: 'draft' } },
        })
        expect(response.status()).toBe(422)
      })

      await test.step('APP-PAGES-PUBLISHING-009: duplicate slug returns 409 CONFLICT envelope', async () => {
        await request.post('/api/tables/posts/records', {
          data: {
            fields: {
              title: 'Unique Post',
              slug: 'unique-post',
              body: 'Original',
              status: 'published',
            },
          },
        })
        const response = await request.post('/api/tables/posts/records', {
          data: {
            fields: { title: 'Duplicate', slug: 'unique-post', body: 'Copy', status: 'draft' },
          },
        })
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
      })

      // ── Surface 3: Category & Tag Patterns ─────────────────────────────

      await test.step('APP-PAGES-PUBLISHING-010: category page resolves collection + nested filter', async () => {
        await resetPublicSchema()
        await startServerWithSchema(categorySchema)
        await seedCategoriesAndTags(executeQuery)
        await seedCategoryPosts(executeQuery)
        await page.goto('/blog/category/technology')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Category: Technology')
        await expect(page).toHaveTitle('Technology - Blog Categories')
        await expect(page.getByRole('link', { name: 'Tech Post 11' })).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLISHING-011: nested $record.* substitution excludes other categories + drafts', async () => {
        await page.goto('/blog/category/technology')
        await expect(page.getByRole('link', { name: 'Design Article' })).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'Hidden Tech Draft' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-PUBLISHING-012: tag page mirrors category collection pattern', async () => {
        await page.goto('/blog/tag/javascript')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tag: javascript')
        await expect(page).toHaveTitle('Tagged: javascript')
      })

      await test.step('APP-PAGES-PUBLISHING-013: filtered list pagination renders numbered controls', async () => {
        await page.goto('/blog/category/technology')
        const pagination = page.getByRole('navigation', { name: 'pagination' })
        await expect(pagination).toBeVisible()
        await expect(pagination.getByRole('link', { name: '2', exact: true })).toBeVisible()
      })

      // ── Surface 4: RSS Feed Generation ─────────────────────────────────

      await test.step('APP-PAGES-PUBLISHING-014: /feed.xml endpoint emits RSS XML', async () => {
        await resetPublicSchema()
        await startServerWithSchema(rssSchema)
        await seedRssPosts(executeQuery)
        const response = await request.get('/feed.xml')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('xml')
        const body = await response.text()
        expect(body).toContain('<rss')
        expect(body).toContain('<channel>')
      })

      await test.step('APP-PAGES-PUBLISHING-015: each <item> includes title/description/link/pubDate', async () => {
        const body = await (await request.get('/feed.xml')).text()
        expect(body).toContain('<item>')
        expect(body).toContain('<title>Getting Started with Sovrium</title>')
        expect(body).toContain(
          '<description>Learn how to set up your first Sovrium application.</description>'
        )
        expect(body).toContain('<link>')
        expect(body).toContain('/blog/getting-started-with-sovrium')
        expect(body).toContain('<pubDate>')
      })

      await test.step('APP-PAGES-PUBLISHING-016: feed respects collection published-only filter', async () => {
        const body = await (await request.get('/feed.xml')).text()
        expect(body).not.toContain('Draft Post Title')
        expect(body).toContain('Getting Started with Sovrium')
      })

      await test.step('APP-PAGES-PUBLISHING-017: <channel> populated from app metadata', async () => {
        const body = await (await request.get('/feed.xml')).text()
        expect(body).toContain('<title>')
        expect(body).toContain('rss-blog-app')
      })

      await test.step('APP-PAGES-PUBLISHING-018: rss.limit caps emitted items', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          ...rssSchema,
          pages: [{ ...rssSchema.pages[0], rss: { limit: 5 } }],
        })
        await seedManyRssPosts(executeQuery)
        const body = await (await request.get('/feed.xml')).text()
        const itemCount = (body.match(/<item>/g) || []).length
        expect(itemCount).toBe(5)
      })

      await test.step('APP-PAGES-PUBLISHING-019: rss on a single markdown-file page emits one feed item per level-2 heading, deep-linked to the on-page anchor slug', async () => {
        await resetPublicSchema()
        await startServerWithSchema(markdownRssSchema, { env: RSS_MARKDOWN_ENV })
        const newestHeading = 'v2.0.0 — 5 June 2026'
        const olderHeading = 'v1.0.0 — 15 April 2026'
        const newestSlug = anchorSlug(newestHeading)
        const olderSlug = anchorSlug(olderHeading)
        const response = await request.get('/feed.xml')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('xml')
        const body = await response.text()
        expect(body).toContain('<rss')
        expect(body).toContain('version="2.0"')
        expect(body).toContain('<channel>')
        expect(body).toContain('markdown-rss-app')
        const itemCount = (body.match(/<item>/g) || []).length
        expect(itemCount).toBe(2)
        expect(body).toContain(`<title>${newestHeading}</title>`)
        expect(body).toContain(`<title>${olderHeading}</title>`)
        expect(body).toContain(`/changelog#${newestSlug}`)
        expect(body).toContain(`/changelog#${olderSlug}`)
        expect(body).toContain('<guid isPermaLink="true">')
        expect(body).toContain('Formula fields and cross-dialect numeric coercion')
        expect(body).toContain('first stable release ships tables')
        const pubDates = [...body.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => m[1] ?? '')
        expect(pubDates.length).toBeGreaterThanOrEqual(2)
        for (const value of pubDates) {
          expect(Number.isNaN(Date.parse(value))).toBe(false)
        }
        const newestPubDate = pubDates.find((value) => value.includes('2026') && /Jun/.test(value))
        expect(newestPubDate).toBeTruthy()
      })

      // ── Surface 6: RSS channel identity from the rss page's meta ───────────

      await test.step('APP-PAGES-PUBLISHING-020: page meta drives the feed <channel> identity', async () => {
        await resetPublicSchema()
        await startServerWithSchema(markdownRssMetaSchema, { env: RSS_MARKDOWN_ENV })
        const body = await (await request.get('/feed.xml')).text()
        expect(body).toContain('<title>Release notes</title>')
        expect(body).toContain('<description>Everything that shipped, newest first.</description>')
        expect(body).not.toContain('<title>markdown-rss-meta-app</title>')
      })

      await test.step('APP-PAGES-PUBLISHING-021: a $t: page meta.title resolves to the default locale', async () => {
        await resetPublicSchema()
        await startServerWithSchema(markdownRssI18nSchema, { env: RSS_MARKDOWN_ENV })
        const body = await (await request.get('/feed.xml')).text()
        expect(body).toContain('<title>Changelog</title>')
        expect(body).not.toContain('$t:feedTitle')
        expect(body).not.toContain('Journal des modifications')
      })

      {
        await test.step('APP-PAGES-ACCESS-PUBLISHING-REGRESSION-2: a feed reader discovers the feed from the page that publishes it', async () => {
          await startServerWithSchema(rssWithAboutSchema, { freshDatabase: true })
          await seedRssPosts(executeQuery)
        })

        await test.step('APP-PAGES-PUBLISHING-022: the rss page links its feed; the about page does not', async () => {
          await page.goto('/blog/getting-started-with-sovrium')
          const discovery = page.locator('link[rel="alternate"][type="application/rss+xml"]')
          await expect(discovery).toHaveCount(1)
          expect(new URL((await discovery.getAttribute('href')) ?? '', page.url()).pathname).toBe(
            '/feed.xml'
          )
          await page.goto('/about')
          await expect(
            page.locator('link[rel="alternate"][type="application/rss+xml"]')
          ).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-ACCESS-PUBLISHING-FEED-REGRESSION: a newsroom publishes only its public collection as a feed', async () => {
          // Both schemas declare the same two tables, so the newsroom is seeded once
          // and the second boot reuses the same database.
          await startServerWithSchema(editorialOnlyFeedSchema, { freshDatabase: true })
          await seedNewsroom(executeQuery)
        })

        await test.step('APP-PAGES-PUBLISHING-023: a feed only a gated page declares answers 404 anonymously', async () => {
          const response = await request.get('/feed.xml')
          expect(response.status()).toBe(404)
          expect(await response.text()).not.toContain('Mayor to resign before council vote')
        })

        await test.step('APP-PAGES-PUBLISHING-025: a signed-in admin still gets no feed from the gated page', async () => {
          await createAuthenticatedAdmin({
            email: 'chief.editor@harbour-gazette.test',
            password: 'ChiefEditor123!',
            name: 'Ines Carvalho',
          })
          const response = await page.request.get('/feed.xml')
          expect(response.status()).toBe(404)
          expect(await response.text()).not.toContain('Mayor to resign before council vote')
        })

        await test.step('APP-PAGES-PUBLISHING-024: the public news collection feeds, the gated desk before it does not', async () => {
          await startServerWithSchema(newsroomFeedSchema)
          const response = await request.get('/feed.xml')
          const body = await response.text()
          expect(response.status()).toBe(200)
          expect(body).toContain('Ferry timetable changes for the winter season')
          expect(body).not.toContain('Mayor to resign before council vote')
        })
      }

      {
        await test.step('APP-PAGES-ACCESS-PUBLISHING-REGRESSION-3: a feed reader subscribes to a publication under its own name', async () => {
          await startServerWithSchema(fieldNotesFeedSchema, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO posts (title, slug, excerpt, status, published_at) VALUES ('Your app is a config file, and that changes the argument', 'your-app-is-a-config-file', 'Config is the argument.', 'Published', '2026-09-20T09:00:00Z')"
          )
        })

        await test.step('APP-PAGES-PUBLISHING-026: the channel is named Field Notes', async () => {
          const body = await (await request.get('/feed.xml')).text()
          expect(body).toContain('<title>Field Notes</title>')
        })
      }

      {
        const { body } =
          await test.step('APP-PAGES-ACCESS-PUBLISHING-FEED-REGRESSION-2: a public feed carries no row, field or trashed story a guest may not read', async () => {
            await startServerWithSchema(gazetteStoriesFeed('all'), { freshDatabase: true })
            await seedGazetteStories(executeQuery)
            const body = await (await request.get('/feed.xml')).text()

            return { body }
          })

        await test.step('APP-PAGES-PUBLISHING-027: the feed leaves out a row the row-level rule hides', async () => {
          expect(body).toContain('Ferry timetable changes for the winter season')
          expect(body).not.toContain('Mayor to resign before council vote')
        })

        await test.step('APP-PAGES-PUBLISHING-028: the feed leaves out a field a guest may not read', async () => {
          expect(body).not.toContain('fares rise twelve percent')
        })

        await test.step('APP-PAGES-PUBLISHING-029: the feed leaves out a trashed row', async () => {
          expect(body).not.toContain('Harbour market reopens after renovation')
        })

        await test.step('APP-PAGES-PUBLISHING-030: a table a guest may not read feeds none of its rows', async () => {
          await startServerWithSchema(gazetteStoriesFeed(['admin']))
          const gated = await (await request.get('/feed.xml')).text()
          expect(gated).not.toContain('Ferry timetable changes for the winter season')
        })

        await test.step('APP-PAGES-PUBLISHING-031: a table whose every field is closed to a guest feeds no item at all', async () => {
          await startServerWithSchema(membersOnlyStoriesFeed(), { freshDatabase: true })
          await seedGazetteStories(executeQuery)
          const closed = await request.get('/feed.xml')
          const closedBody = await closed.text()
          expect(closed.status()).toBe(200)
          expect(closedBody).toContain('<channel>')
          expect(closedBody).not.toContain('<item>')
          expect(closedBody).not.toContain('/news/')
        })

        await test.step('APP-PAGES-PUBLISHING-032: a feed filtered on a count a guest may not read lists her no item, and its record pages answer as outside the collection', async () => {
          await startServerWithSchema(tippedStoriesFeed, { freshDatabase: true })
          await executeQuery(TIPPED_STORY_ROWS)
          const tipped = await request.get('/feed.xml')
          const tippedBody = await tipped.text()
          expect(tipped.status()).toBe(200)
          expect(tippedBody).toContain('<channel>')
          expect(tippedBody).not.toContain('<item>')
          expect(tippedBody).not.toContain('/news/ferry-operator')
          for (const slug of ['ferry-operator', 'winter-timetable']) {
            expect((await request.get(`/news/${slug}`)).status(), slug).toBe(404)
          }
        })

        await test.step('APP-PAGES-PUBLISHING-033: a contentDir page feeds items linked to the index article at its bare path', async () => {
          // An earlier step anchored `markdown.file` elsewhere; this app's
          // paths are written from the repository root
          await startServerWithSchema(contentDirChangelogSchema, {
            env: { SOVRIUM_CONTENT_DIR: process.cwd() },
            freshDatabase: true,
          })
          const index = await request.get('/en/changelog')
          expect(index.status()).toBe(200)
          const origin = new URL(index.url()).origin
          const response = await request.get('/feed.xml')
          const feed = await response.text()
          expect(response.status()).toBe(200)
          expect(feed).toContain('<title>v0.40.0 — 19 October 2026</title>')
          expect(feed).not.toContain(':slug')
          const addresses = itemAddresses(feed)
          expect(addresses).toContain(`${origin}/en/changelog#v0400-19-october-2026`)
          expect(addresses).toContain(`${origin}/en/changelog#v0390-15-october-2026`)
          for (const address of new Set(addresses.map((value) => new URL(value).pathname))) {
            expect((await request.get(address)).status(), address).toBe(200)
          }
        })

        // One feed per page: the members-only boatyard is a superset of the
        // two-feeds one, so one boot serves every step below.
        await startServerWithSchema(boatyardGatedFeedSchema, { freshDatabase: true })
        await seedBoatyardJournal(executeQuery)
        await seedBoatyardMemberNotes(executeQuery)

        await test.step('APP-PAGES-PUBLISHING-035: a second page declaring rss.path publishes its own feed at that address', async () => {
          const response = await request.get('/journal/feed.xml')
          const feed = await response.text()
          expect(response.status()).toBe(200)
          expect(response.headers()['content-type']).toContain('application/rss+xml')
          expect(channelTitleOf(feed)).toBe('Yard Journal')
          expect(feed).toContain('<title>Relaunching the Marie-Louise after her refit</title>')
          expect(feed).toContain('/journal/marie-louise-relaunch')
          expect(feed).toMatch(/<atom:link[^>]*href="[^"]*\/journal\/feed\.xml"/)
          expect(feed).not.toContain('v0.40.0')
        })

        await test.step('APP-PAGES-PUBLISHING-036: the first page declaring rss without a path keeps publishing /feed.xml, unchanged by a second feed', async () => {
          const response = await request.get('/feed.xml')
          const feed = await response.text()
          expect(response.status()).toBe(200)
          expect(channelTitleOf(feed)).toBe('Changelog')
          expect(feed).toContain('<title>v0.40.0 — 19 October 2026</title>')
          expect(feed).toMatch(/<atom:link[^>]*href="https?:\/\/[^/"]+\/feed\.xml"/)
          expect(feed).not.toContain('Relaunching the Marie-Louise')
        })

        await test.step('APP-PAGES-PUBLISHING-037: each page declaring rss announces its own feed in its head', async () => {
          await page.goto('/journal/marie-louise-relaunch')
          const journalDiscovery = page.locator('link[rel="alternate"][type="application/rss+xml"]')
          await expect(journalDiscovery).toHaveCount(1)
          expect(
            new URL((await journalDiscovery.getAttribute('href')) ?? '', page.url()).pathname
          ).toBe('/journal/feed.xml')
          await expect(journalDiscovery).toHaveAttribute('title', 'Yard Journal')
          await page.goto('/en/changelog')
          const changelogDiscovery = page.locator(
            'link[rel="alternate"][type="application/rss+xml"]'
          )
          await expect(changelogDiscovery).toHaveCount(1)
          expect(
            new URL((await changelogDiscovery.getAttribute('href')) ?? '', page.url()).pathname
          ).toBe('/feed.xml')
          await expect(changelogDiscovery).toHaveAttribute('title', 'Changelog')
        })

        await test.step('APP-PAGES-PUBLISHING-038: the feed address of a page behind access answers 404, while the public feeds beside it are served', async () => {
          const anonymous = await request.get('/members/feed.xml')
          expect(anonymous.status()).toBe(404)
          expect(await anonymous.text()).not.toContain('Winter berth prices for members')
          await createAuthenticatedUser({
            email: 'skipper@quayside-boatyard.test',
            password: 'SkipperPass123!',
            name: 'Maelle Riou',
          })
          const signedIn = await page.request.get('/members/feed.xml')
          expect(signedIn.status()).toBe(404)
          expect(await signedIn.text()).not.toContain('Winter berth prices for members')
          expect((await request.get('/feed.xml')).status()).toBe(200)
          expect((await request.get('/journal/feed.xml')).status()).toBe(200)
        })

        await test.step('APP-PAGES-PUBLISHING-039: sovrium validate refuses two pages publishing a feed at the same address, naming both pages', async () => {
          const shared = await validateAppYaml(
            [
              'name: corner-bookshop',
              'pages:',
              bookshopFeedPage('journal', '/journal', '{ path: /journal/feed.xml }'),
              bookshopFeedPage('notebook', '/notebook', '{ path: /journal/feed.xml }'),
              '',
            ].join('\n')
          )
          expect(shared.exitCode, shared.stdout).toBe(1)
          expect(shared.stderr).toContain(
            'Pages "journal" and "notebook" both publish a feed at /journal/feed.xml'
          )
          const bothDefault = await validateAppYaml(
            [
              'name: corner-bookshop',
              'pages:',
              bookshopFeedPage('changelog', '/changelog', 'true'),
              bookshopFeedPage('journal', '/journal', 'true'),
              '',
            ].join('\n')
          )
          expect(bothDefault.exitCode, bothDefault.stderr).toBe(0)
        })

        await test.step('APP-PAGES-PUBLISHING-034: with BASE_URL set, every URL the feed writes is built on it', async () => {
          const canonical = 'https://changelog.harbour.example'
          await startServerWithSchema(contentDirChangelogSchema, {
            env: { BASE_URL: canonical },
            mode: 'spawn',
            freshDatabase: true,
          })
          const response = await request.get('/feed.xml')
          const feed = await response.text()
          expect(response.status()).toBe(200)
          expect(feed).toMatch(new RegExp(`<channel>[\\s\\S]*?<link>${canonical}/[^<]*</link>`))
          expect(feed).toMatch(new RegExp(`<atom:link[^>]*href="${canonical}/feed\\.xml"`))
          const addresses = itemAddresses(feed)
          expect(addresses.length).toBeGreaterThanOrEqual(4)
          for (const address of addresses) {
            expect(address.startsWith(`${canonical}/`), address).toBe(true)
          }
          expect(feed).not.toContain(new URL(response.url()).host)
        })

        await test.step('APP-PAGES-PUBLISHING-040: a markdown-file feed reads each heading date wherever it stands and writes it as that day at 00:00 UTC, whatever the server time zone', async () => {
          const contentRoot = await mkdtemp(join(tmpdir(), 'sovrium-rss-dates-'))
          await writeFile(join(contentRoot, 'changelog.md'), DATED_CHANGELOG, 'utf-8')
          try {
            for (const timeZone of ['Europe/Paris', 'America/Los_Angeles']) {
              await startServerWithSchema(
                {
                  name: 'atelier-changelog',
                  pages: [
                    {
                      id: '1',
                      name: 'changelog',
                      path: '/changelog',
                      components: [],
                      markdown: { file: 'changelog.md' },
                      rss: { limit: 20 },
                    },
                  ],
                },
                { mode: 'spawn', env: { SOVRIUM_CONTENT_DIR: contentRoot, TZ: timeZone } }
              )
              const response = await request.get('/feed.xml')
              expect(response.status(), timeZone).toBe(200)
              const body = await response.text()
              const items = [...body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1] ?? '')
              const pubDateOf = (heading: string): string | undefined => {
                const item = items.find((candidate) =>
                  candidate.includes(`<title>${heading}</title>`)
                )
                return item === undefined
                  ? undefined
                  : /<pubDate>([^<]+)<\/pubDate>/.exec(item)?.[1]
              }
              for (const [heading, pubDate] of DATED_CHANGELOG_PUBDATES) {
                expect(pubDateOf(heading), `${heading} (${timeZone})`).toBe(pubDate)
              }
              const lastBuildDate = /<lastBuildDate>([^<]+)<\/lastBuildDate>/.exec(body)?.[1]
              expect(lastBuildDate, timeZone).toBeDefined()
              expect(pubDateOf('Unreleased'), timeZone).toBe(lastBuildDate)
            }
          } finally {
            await rm(contentRoot, { recursive: true, force: true })
          }
        })

        await test.step('APP-PAGES-PUBLISHING-041: the feed of a linked markdown file outside the project folder answers 404', async () => {
          await expectLinkedChangelogFeedInsideProjectOnly(startServerWithSchema, request)
        })
      }
    }
  )

  // ── Feed autodiscovery ──────────────────────────────────────

  test(
    'APP-PAGES-PUBLISHING-022: a page that declares rss announces its feed in the head; a page without rss does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery, page }) => {
      // GIVEN: the rss blog, plus an about page that publishes no feed
      await startServerWithSchema(rssWithAboutSchema)
      await seedRssPosts(executeQuery)
      const feed = await (await request.get('/feed.xml')).text()
      const channelTitle = /<channel>\s*<title>([^<]+)<\/title>/.exec(feed)?.[1]
      expect(channelTitle).toBeDefined()

      // WHEN: a feed reader opens a post, the page that publishes the feed
      await page.goto('/blog/getting-started-with-sovrium')

      // THEN: the head carries exactly one autodiscovery link, pointing at the feed and
      // titled like it
      const discovery = page.locator('link[rel="alternate"][type="application/rss+xml"]')
      await expect(discovery).toHaveCount(1)
      const href = await discovery.getAttribute('href')
      expect(new URL(href ?? '', page.url()).pathname).toBe('/feed.xml')
      await expect(discovery).toHaveAttribute('title', channelTitle ?? '')

      // AND: the about page, which declares no rss, announces nothing
      await page.goto('/about')
      await expect(page.locator('h1')).toHaveText('About the blog')
      await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveCount(0)
    }
  )

  // ── @spec tests: Feed access (Surface 5) ────────────────────────────────

  test(
    'APP-PAGES-PUBLISHING-023: a feed declared by a page behind access answers 404 to an anonymous reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a newsroom whose only feed is declared by the editorial desk, a
      // collection restricted to the editor role and to admins
      await startServerWithSchema(editorialOnlyFeedSchema)
      await seedNewsroom(executeQuery)

      // WHEN: a feed reader, which carries no session, requests the feed
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: the feed does not exist for it: 404, never 403, so the reader
      // cannot even learn that a restricted feed is there
      expect(response.status()).toBe(404)

      // AND: no unpublished headline or excerpt reaches the response
      expect(body).not.toContain('Mayor to resign before council vote')
      expect(body).not.toContain('Shipyard layoffs confirmed by two sources')
      expect(body).not.toContain('Embargoed until the press conference')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-024: the feed is built from the first public page declaring rss, never from a gated one before it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the editorial desk declares a feed first, the public news
      // collection second
      await startServerWithSchema(newsroomFeedSchema)
      await seedNewsroom(executeQuery)

      // WHEN: an anonymous feed reader requests the feed
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: the feed is served, built from the public news collection
      expect(response.status()).toBe(200)
      expect(body).toContain('<title>Harbour Gazette</title>')
      expect(body).toContain('Ferry timetable changes for the winter season')
      expect(body).toContain('/news/ferry-winter-timetable')
      expect(body).toContain('Harbour market reopens after renovation')

      // AND: nothing from the editorial desk is in it
      expect(body).not.toContain('Editorial desk')
      expect(body).not.toContain('Mayor to resign before council vote')
      expect(body).not.toContain('/drafts/')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-025: a signed-in reader who may open the gated page still gets no feed from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the newsroom whose only feed is the editorial desk, and an admin
      // signed in, who may open the desk
      await startServerWithSchema(editorialOnlyFeedSchema)
      await seedNewsroom(executeQuery)
      await createAuthenticatedAdmin({
        email: 'chief.editor@harbour-gazette.test',
        password: 'ChiefEditor123!',
        name: 'Ines Carvalho',
      })
      await page.goto('/drafts/mayor-to-resign')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Mayor to resign before council vote'
      )

      // WHEN: the same signed-in session requests the feed
      const response = await page.request.get('/feed.xml')
      const body = await response.text()

      // THEN: the feed is public-only: one cacheable document for every
      // reader, so a session does not open it to a restricted collection
      expect(response.status()).toBe(404)
      expect(body).not.toContain('Mayor to resign before council vote')
      expect(body).not.toContain('Shipyard layoffs confirmed by two sources')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-026: rss.title and rss.description name the feed of a collection page whose title names one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: one page per essay, each titled after its essay, and a feed
      // declared with a name of its own
      await startServerWithSchema(fieldNotesFeedSchema)
      await executeQuery(
        "INSERT INTO posts (title, slug, excerpt, status, published_at) VALUES ('Your app is a config file, and that changes the argument', 'your-app-is-a-config-file', 'Config is the argument.', 'Published', '2026-09-20T09:00:00Z')"
      )

      // WHEN: a feed reader fetches the feed
      const response = await request.get('/feed.xml')

      // THEN: the channel carries the feed's own name and description
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('<title>Field Notes</title>')
      expect(body).toContain(
        '<description>Essays on building and running software a small team owns.</description>'
      )

      // AND: not the app's slug or description, and not one essay's title
      expect(body).not.toContain('<title>field-notes</title>')
      expect(body).not.toContain('<description>A publication and the desk')

      // AND (control): the essay is an item of it
      expect(body).toContain(
        '<title>Your app is a config file, and that changes the argument</title>'
      )
    }
  )
})

/**
 * A public feed carries only what an anonymous reader may read
 * (`APP-PAGES-PUBLISHING-027` to `-030`).
 *
 * `/feed.xml` is built from a page every visitor may open, so the page's own
 * access is no gate at all. The rows behind it still are: the records API
 * answers an anonymous reader only the rows the row-level rule shows guests,
 * without the fields it hides from them, never a trashed row, and nothing of a
 * table guests may not read. The feed reads the collection's table
 * (`render-rss-feed.ts`) through the records gate as an anonymous visitor.
 */
const gazetteStoriesFeed = (storiesRead: 'all' | readonly ['admin']) =>
  ({
    name: 'harbour-gazette-feed',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'stories',
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'slug', type: 'single-line-text' as const },
          { name: 'excerpt', type: 'single-line-text' as const },
          { name: 'body', type: 'long-text' as const },
          { name: 'status', type: 'single-line-text' as const },
        ],
        permissions: {
          read: storiesRead,
          fields: [{ field: 'excerpt', read: ['admin'] }],
        },
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
        },
      },
    ],
    pages: [
      {
        name: 'story',
        path: '/news/:slug',
        collection: { table: 'stories', slugField: 'slug' },
        rss: true,
        meta: { title: '$record.title', description: 'Harbour Gazette' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
      },
    ],
  }) as const

/**
 * The same public news feed, but every field of a story is read by admins and
 * members alone (`APP-PAGES-PUBLISHING-031`). The table's own read stays open
 * to everyone, so the page and its feed are public; a guest reads no field of
 * a story, and the records API answers her as for a table that does not exist.
 */
const membersOnlyStoriesFeed = () => {
  const app = gazetteStoriesFeed('all')
  const [stories] = app.tables
  const membersOnly = ['admin', 'member'] as const
  return {
    ...app,
    tables: [
      {
        ...stories,
        permissions: {
          read: 'all' as const,
          fields: stories.fields.map((field) => ({ field: field.name, read: membersOnly })),
        },
      },
    ],
  }
}

/** A published story, a draft, and a published story since moved to the trash. */
const seedGazetteStories = async (executeQuery: (sql: string | string[]) => Promise<any>) => {
  await executeQuery([
    "INSERT INTO stories (id, title, slug, excerpt, body, status) VALUES (100, 'Ferry timetable changes for the winter season', 'ferry-winter-timetable', 'Embargoed: fares rise twelve percent in January', 'The winter timetable starts on the first of November.', 'published')",
    "INSERT INTO stories (id, title, slug, excerpt, body, status) VALUES (101, 'Mayor to resign before council vote', 'mayor-to-resign', 'Two sources confirm', 'Draft copy for the desk.', 'draft')",
    "INSERT INTO stories (id, title, slug, excerpt, body, status, deleted_at) VALUES (102, 'Harbour market reopens after renovation', 'harbour-market-reopens', 'Pulled by legal', 'Withdrawn story.', 'published', NOW())",
  ])
}

/**
 * A public news feed of the stories backed by a tip (`APP-PAGES-PUBLISHING-032`).
 * Every visitor reads a story, but its tips — and so the count of them — only
 * admins read. The feed's page lists the stories whose tip count is above
 * zero: a guest, for whom that count is withheld, is answered by the records
 * API as if no story had one, and the feed answers her the same.
 */
const tippedStoriesFeed = {
  name: 'harbour-gazette-tips-feed',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'stories',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'tips',
          type: 'relationship' as const,
          relatedTable: 'tips',
          relationType: 'one-to-many' as const,
          reciprocalField: 'story',
          displayField: 'source',
        },
        { id: 4, name: 'tip_count', type: 'count' as const, relationshipField: 'tips' },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'tips',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'story',
          type: 'relationship' as const,
          relatedTable: 'stories',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
      permissions: { read: ['admin'] as const },
    },
  ],
  pages: [
    {
      name: 'story',
      path: '/news/:slug',
      collection: {
        table: 'stories',
        slugField: 'slug',
        filter: [{ field: 'tip_count', operator: 'gt' as const, value: 0 }],
      },
      rss: true,
      meta: { title: '$record.title', description: 'Harbour Gazette' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
}

/** A story a dock worker tipped the desk about, and one nobody did. */
const TIPPED_STORY_ROWS = [
  "INSERT INTO stories (id, title, slug) VALUES (100, 'Ferry operator under investigation', 'ferry-operator'), (101, 'Winter timetable published', 'winter-timetable')",
  "INSERT INTO tips (id, source, story) VALUES (1, 'Dock worker, night shift', 100)",
]

test.describe('US-PAGES-ACCESS-PUBLISHING: a public feed carries only what an anonymous reader may read', () => {
  test(
    'APP-PAGES-PUBLISHING-027: the feed leaves out a row the row-level rule hides from an anonymous reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a public news feed over stories guests read once published
      await startServerWithSchema(gazetteStoriesFeed('all'))
      await seedGazetteStories(executeQuery)

      // AND (control): the records API lists a guest the published story only
      const records = await (await request.get('/api/tables/stories/records')).json()
      expect(records.records.map((r: any) => r.fields.slug)).toEqual(['ferry-winter-timetable'])

      // WHEN: a feed reader requests the feed
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: it carries the published story and nothing of the draft
      expect(response.status()).toBe(200)
      expect(body).toContain('Ferry timetable changes for the winter season')
      expect(body).not.toContain('Mayor to resign before council vote')
      expect(body).not.toContain('/news/mayor-to-resign')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-028: the feed leaves out a field an anonymous reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the same feed, whose excerpt only an admin reads
      await startServerWithSchema(gazetteStoriesFeed('all'))
      await seedGazetteStories(executeQuery)

      // AND (control): the records API hands a guest the story without its excerpt
      const records = await (await request.get('/api/tables/stories/records')).json()
      expect(records.records[0].fields.excerpt).toBeUndefined()
      expect(records.records[0].fields.body).toBe(
        'The winter timetable starts on the first of November.'
      )

      // WHEN: a feed reader requests the feed
      const body = await (await request.get('/feed.xml')).text()

      // THEN: the item is described by what a guest may read, never the excerpt
      expect(body).toContain('Ferry timetable changes for the winter season')
      expect(body).not.toContain('fares rise twelve percent')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-029: the feed leaves out a trashed row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the same feed, with a published story moved to the trash
      await startServerWithSchema(gazetteStoriesFeed('all'))
      await seedGazetteStories(executeQuery)

      // AND (control): the records API answers the trashed story as missing
      expect((await request.get('/api/tables/stories/records/102')).status()).toBe(404)

      // WHEN: a feed reader requests the feed
      const body = await (await request.get('/feed.xml')).text()

      // THEN: the trashed story is nowhere in it
      expect(body).toContain('Ferry timetable changes for the winter season')
      expect(body).not.toContain('Harbour market reopens after renovation')
      expect(body).not.toContain('/news/harbour-market-reopens')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-030: the feed of a public page over a table an anonymous reader may not read carries none of its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the feed's stories are readable by an admin only
      await startServerWithSchema(gazetteStoriesFeed(['admin']))
      await seedGazetteStories(executeQuery)

      // AND (control): the records API refuses a guest the table
      const records = await request.get('/api/tables/stories/records')
      expect(records.ok()).toBe(false)

      // WHEN: a feed reader requests the feed
      const body = await (await request.get('/feed.xml')).text()

      // THEN: no story reaches it
      expect(body).not.toContain('Ferry timetable changes for the winter season')
      expect(body).not.toContain('/news/ferry-winter-timetable')
      expect(body).not.toContain('Mayor to resign before council vote')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-031: the feed of a public page over a table whose every field is closed to an anonymous reader carries none of its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the public news feed, whose table everyone may read but whose
      // every field only admins and members read, over a published story
      await startServerWithSchema(membersOnlyStoriesFeed())
      await seedGazetteStories(executeQuery)

      // AND (control): the records API lists a guest no story
      expect((await request.get('/api/tables/stories/records')).status()).toBe(404)

      // WHEN: a feed reader requests the feed
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: the page still publishes its feed (the positive control) ...
      expect(response.status()).toBe(200)
      expect(body).toContain('<channel>')
      // ... with no item at all: not the story, not its address, not an empty
      // item standing for a row the guest may not list
      expect(body).not.toContain('<item>')
      expect(body).not.toContain('/news/')
      expect(body).not.toContain('Ferry timetable changes for the winter season')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-032: the feed of a collection filtered on a count an anonymous reader may not read lists her what the records API answers that filter, and so no item standing for a withheld value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the feed of the stories backed by a tip, over a tipped story and
      // an untipped one
      await startServerWithSchema(tippedStoriesFeed)
      await executeQuery(TIPPED_STORY_ROWS)

      // AND (control): a guest lists both stories, without their tip count ...
      const all = await (await request.get('/api/tables/stories/records')).json()
      expect(all.records.map((r: any) => r.fields.slug).sort()).toEqual([
        'ferry-operator',
        'winter-timetable',
      ])
      expect(all.records[0].fields.tip_count).toBeUndefined()
      // ... and the feed's own filter, sent to the records API (which spells
      // `gt` as `greaterThan`), lists her none
      const filter = JSON.stringify({
        and: [{ field: 'tip_count', operator: 'greaterThan', value: 0 }],
      })
      const filtered = await request.get(
        `/api/tables/stories/records?filter=${encodeURIComponent(filter)}`
      )
      expect(filtered.status()).toBe(200)
      expect((await filtered.json()).records).toEqual([])

      // WHEN: a feed reader requests the feed
      const response = await request.get('/feed.xml')
      const body = await response.text()

      // THEN: the page still publishes its feed (the positive control) ...
      expect(response.status()).toBe(200)
      expect(body).toContain('<channel>')
      // ... with no item: the tipped story is not told apart from the other
      expect(body).not.toContain('<item>')
      expect(body).not.toContain('Ferry operator under investigation')
      expect(body).not.toContain('/news/ferry-operator')

      // AND: the story's own page answers her as one outside the collection,
      // exactly as the untipped story's does
      for (const slug of ['ferry-operator', 'winter-timetable']) {
        const page = await request.get(`/news/${slug}`)
        expect(page.status(), slug).toBe(404)
        expect(await page.text(), slug).not.toContain('Ferry operator under investigation')
      }
    }
  )

  // ── @spec tests: the feed of a contentDir page (Surface 8) ────────────────

  test(
    'APP-PAGES-PUBLISHING-033: the feed of a contentDir page links each item to an address that exists, the index article at its bare path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a changelog served from a folder of articles at
      //        /en/changelog/:slug, whose `en` article is the index, and no
      //        BASE_URL set
      await startServerWithSchema(contentDirChangelogSchema)
      const index = await request.get('/en/changelog')
      expect(index.status()).toBe(200)
      const origin = new URL(index.url()).origin

      // WHEN: a feed reader requests the feed
      const response = await request.get('/feed.xml')
      const feed = await response.text()

      // THEN: each release heading is one item...
      expect(response.status()).toBe(200)
      expect(feed).toContain('<title>v0.40.0 — 19 October 2026</title>')
      expect(feed).toContain('<title>v0.39.0 — 15 October 2026</title>')

      // ...whose link and guid name the index article at its bare path, the
      // heading as its anchor, on the request's origin: never a literal :slug
      expect(feed).not.toContain(':slug')
      const addresses = itemAddresses(feed)
      expect(addresses).toContain(`${origin}/en/changelog#v0400-19-october-2026`)
      expect(addresses).toContain(`${origin}/en/changelog#v0390-15-october-2026`)

      // AND: every address the items name is a page the server answers
      for (const address of new Set(addresses.map((value) => new URL(value).pathname))) {
        expect((await request.get(address)).status(), address).toBe(200)
      }
    }
  )

  test(
    'APP-PAGES-PUBLISHING-034: with BASE_URL set, every URL the feed writes is built on it, not on the address the request came in on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same changelog, deployed behind a router at
      //        https://changelog.harbour.example, the address the operator
      //        names in BASE_URL. The request below comes in on 127.0.0.1.
      const canonical = 'https://changelog.harbour.example'
      await startServerWithSchema(contentDirChangelogSchema, {
        env: { BASE_URL: canonical },
        mode: 'spawn',
      })

      // WHEN: a feed reader requests the feed
      const response = await request.get('/feed.xml')
      const feed = await response.text()
      expect(response.status()).toBe(200)

      // THEN: the channel link and the feed's own atom:link are on BASE_URL...
      expect(feed).toMatch(new RegExp(`<channel>[\\s\\S]*?<link>${canonical}/[^<]*</link>`))
      expect(feed).toMatch(new RegExp(`<atom:link[^>]*href="${canonical}/feed\\.xml"`))

      // ...and so is every item's link and guid
      const addresses = itemAddresses(feed)
      expect(addresses.length).toBeGreaterThanOrEqual(4)
      for (const address of addresses) {
        expect(address.startsWith(`${canonical}/`), address).toBe(true)
      }

      // AND: the address the request came in on appears nowhere in the feed
      expect(feed).not.toContain(new URL(response.url()).host)
    }
  )
})

// ── Surface 9: one feed per page (APP-PAGES-PUBLISHING-035..039) ────────────
//
// A boatyard's site publishes two series: its release notes, a changelog
// served from a folder of articles whose feed is the app's `/feed.xml` as it
// always was, and a journal of the yard's work, a collection over a table,
// whose feed lives at an address of its own named by `rss.path`. Each page
// announces its own feed in its head. A members-only notebook declaring a feed
// of its own publishes nothing: its address answers 404 like `/feed.xml` does
// for a gated page.

const journalEntriesTable = {
  name: 'journal_entries',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
    { name: 'excerpt', type: 'single-line-text' },
    { name: 'published_at', type: 'datetime' },
  ],
  unique: [{ fields: ['slug'] }],
  permissions: { read: 'all' },
} as const

const boatyardChangelogPage = {
  name: 'changelog',
  path: '/en/changelog/:slug',
  rss: true,
  meta: { lang: 'en-US', title: 'Changelog', description: 'What changed in each release.' },
  contentDir: {
    directory: 'specs/fixtures/content/rss-content-dir/changelog',
    slugFrom: 'filename' as const,
    include: '*.md',
    index: 'en',
  },
  markdown: { file: 'specs/fixtures/content/rss-content-dir/changelog/en.md' },
  components: [],
} as const

const boatyardJournalPage = {
  name: 'journal',
  path: '/journal/:slug',
  collection: { table: 'journal_entries', slugField: 'slug' },
  rss: {
    path: '/journal/feed.xml',
    title: 'Yard Journal',
    description: 'What the yard built, mended and launched this season.',
  },
  meta: { lang: 'en-US', title: '$record.title · Yard Journal', description: '$record.excerpt' },
  components: [{ type: 'text', element: 'h1', content: '$record.title' }],
} as const

/** The changelog keeps `/feed.xml`; the journal publishes at `/journal/feed.xml`. */
const boatyardTwoFeedsSchema = {
  name: 'quayside-boatyard',
  description: 'A boatyard on the quay.',
  tables: [journalEntriesTable],
  pages: [boatyardChangelogPage, boatyardJournalPage],
} as const

/** The same site, plus a members-only notebook declaring a feed of its own. */
const boatyardGatedFeedSchema = {
  ...boatyardTwoFeedsSchema,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    journalEntriesTable,
    {
      name: 'member_notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'excerpt', type: 'single-line-text' },
        { name: 'published_at', type: 'datetime' },
      ],
      unique: [{ fields: ['slug'] }],
    },
  ],
  pages: [
    boatyardChangelogPage,
    boatyardJournalPage,
    {
      name: 'member-notes',
      path: '/members/notes/:slug',
      access: 'authenticated',
      collection: { table: 'member_notes', slugField: 'slug' },
      rss: { path: '/members/feed.xml', title: 'Members notebook' },
      meta: { lang: 'en-US', title: 'Members notebook' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

const seedBoatyardJournal = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "journal_entries" (title, slug, excerpt, published_at)
     VALUES
       ('Relaunching the Marie-Louise after her refit', 'marie-louise-relaunch', 'Twelve weeks on the slip, and she floats level again.', '2026-10-20T09:00:00Z'),
       ('A new oak keel for the pilot cutter', 'pilot-cutter-keel', 'The keel timber arrived from the Limousin mill.', '2026-10-12T15:00:00Z')`
  )
}

const seedBoatyardMemberNotes = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "member_notes" (title, slug, excerpt, published_at)
     VALUES ('Winter berth prices for members', 'winter-berth-prices', 'Not to be shared before the general meeting.', '2026-10-22T08:00:00Z')`
  )
}

/** The channel title of an RSS document. */
const channelTitleOf = (feed: string): string | undefined =>
  /<channel>\s*<title>([^<]+)<\/title>/.exec(feed)?.[1]

/**
 * Write an `app.yaml` under a fresh temp directory and run `sovrium validate`
 * on it, the way a developer checks a configuration before starting it.
 */
async function validateAppYaml(
  yaml: string
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-rss-path-'))
  try {
    const configPath = join(root, 'app.yaml')
    await writeFile(configPath, yaml)
    return await captureCliCommand('validate', [configPath])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** A page of a bookshop site declaring a feed, as YAML lines of a `pages` list. */
const bookshopFeedPage = (name: string, path: string, rss: string): string =>
  [
    `  - name: ${name}`,
    `    path: ${path}`,
    `    rss: ${rss}`,
    `    components: [{ type: text, element: h1, content: ${name} }]`,
  ].join('\n')

test.describe('US-PAGES-ACCESS-PUBLISHING: one feed per page', () => {
  test(
    'APP-PAGES-PUBLISHING-035: a second page declaring rss.path publishes its own feed at that address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a boatyard whose changelog publishes /feed.xml, and whose
      //        journal, a collection page, names its feed /journal/feed.xml
      await startServerWithSchema(boatyardTwoFeedsSchema)
      await seedBoatyardJournal(executeQuery)

      // WHEN: a feed reader requests the journal's feed
      const response = await request.get('/journal/feed.xml')
      const feed = await response.text()

      // THEN: it is an RSS document...
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/rss+xml')

      // ...named after the journal, carrying the journal's entries linked to
      // their own pages
      expect(channelTitleOf(feed)).toBe('Yard Journal')
      expect(feed).toContain('What the yard built, mended and launched this season.')
      expect(feed).toContain('<title>Relaunching the Marie-Louise after her refit</title>')
      expect(feed).toContain('<title>A new oak keel for the pilot cutter</title>')
      expect(feed).toContain('/journal/marie-louise-relaunch')

      // AND: the feed names its own address as itself, not /feed.xml
      expect(feed).toMatch(/<atom:link[^>]*href="[^"]*\/journal\/feed\.xml"/)
      expect(feed).not.toMatch(/<atom:link[^>]*href="https?:\/\/[^/"]+\/feed\.xml"/)

      // AND: nothing of the changelog is in it
      expect(feed).not.toContain('v0.40.0')
      expect(feed).not.toContain('<title>Changelog</title>')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-036: the first page declaring rss without a path keeps publishing /feed.xml, unchanged by a second feed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the same boatyard, with a journal feed of its own
      await startServerWithSchema(boatyardTwoFeedsSchema)
      await seedBoatyardJournal(executeQuery)

      // WHEN: a feed reader requests the app's /feed.xml
      const response = await request.get('/feed.xml')
      const feed = await response.text()

      // THEN: it is the changelog's feed, as it was before the journal had one
      expect(response.status()).toBe(200)
      expect(channelTitleOf(feed)).toBe('Changelog')
      expect(feed).toContain('<title>v0.40.0 — 19 October 2026</title>')
      expect(feed).toContain('<title>v0.39.0 — 15 October 2026</title>')
      expect(feed).toMatch(/<atom:link[^>]*href="https?:\/\/[^/"]+\/feed\.xml"/)

      // AND: none of the journal's entries reach it
      expect(feed).not.toContain('Relaunching the Marie-Louise')
      expect(feed).not.toContain('Yard Journal')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-037: each page declaring rss announces its own feed in its head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the boatyard with two feeds
      await startServerWithSchema(boatyardTwoFeedsSchema)
      await seedBoatyardJournal(executeQuery)

      // WHEN: a feed reader opens a journal entry
      await page.goto('/journal/marie-louise-relaunch')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Relaunching the Marie-Louise after her refit'
      )

      // THEN: its head announces exactly one feed, the journal's, under the
      //       journal's name
      const journalDiscovery = page.locator('link[rel="alternate"][type="application/rss+xml"]')
      await expect(journalDiscovery).toHaveCount(1)
      expect(
        new URL((await journalDiscovery.getAttribute('href')) ?? '', page.url()).pathname
      ).toBe('/journal/feed.xml')
      await expect(journalDiscovery).toHaveAttribute('title', 'Yard Journal')

      // WHEN: the same reader opens the changelog
      await page.goto('/en/changelog')

      // THEN: the changelog still announces /feed.xml, and only it
      const changelogDiscovery = page.locator('link[rel="alternate"][type="application/rss+xml"]')
      await expect(changelogDiscovery).toHaveCount(1)
      expect(
        new URL((await changelogDiscovery.getAttribute('href')) ?? '', page.url()).pathname
      ).toBe('/feed.xml')
      await expect(changelogDiscovery).toHaveAttribute('title', 'Changelog')
    }
  )

  test(
    'APP-PAGES-PUBLISHING-038: the feed address of a page behind access answers 404, while the public feeds beside it are served',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery, page, createAuthenticatedUser }) => {
      // GIVEN: the boatyard, plus a members-only notebook declaring a feed at
      //        /members/feed.xml
      await startServerWithSchema(boatyardGatedFeedSchema)
      await seedBoatyardJournal(executeQuery)
      await seedBoatyardMemberNotes(executeQuery)

      // WHEN: an anonymous feed reader requests the notebook's feed
      const anonymous = await request.get('/members/feed.xml')

      // THEN: it does not exist for her: 404, never 403, and no note leaks
      expect(anonymous.status()).toBe(404)
      expect(await anonymous.text()).not.toContain('Winter berth prices for members')

      // WHEN: a signed-in member, who may open the notebook, requests it
      await createAuthenticatedUser({
        email: 'skipper@quayside-boatyard.test',
        password: 'SkipperPass123!',
        name: 'Maelle Riou',
      })
      const signedIn = await page.request.get('/members/feed.xml')

      // THEN: still 404: a feed is one public document for every reader
      expect(signedIn.status()).toBe(404)
      expect(await signedIn.text()).not.toContain('Winter berth prices for members')

      // AND (control): the two public feeds are served
      expect((await request.get('/feed.xml')).status()).toBe(200)
      expect((await request.get('/journal/feed.xml')).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-039: sovrium validate refuses two pages publishing a feed at the same address, naming both pages',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a bookshop whose notebook page was copied from its journal,
      //        rss.path included
      // WHEN: the developer validates it
      const sameExplicitPath = await validateAppYaml(
        [
          'name: corner-bookshop',
          'pages:',
          bookshopFeedPage('journal', '/journal', '{ path: /journal/feed.xml }'),
          bookshopFeedPage('notebook', '/notebook', '{ path: /journal/feed.xml }'),
          '',
        ].join('\n')
      )

      // THEN: it is refused, naming both pages and the address
      expect(sameExplicitPath.exitCode, sameExplicitPath.stdout).toBe(1)
      expect(sameExplicitPath.stderr).toContain(
        'Pages "journal" and "notebook" both publish a feed at /journal/feed.xml'
      )

      // GIVEN: a page naming /feed.xml while an earlier page already publishes
      //        there by default
      // WHEN: the developer validates it
      const defaultAddress = await validateAppYaml(
        [
          'name: corner-bookshop',
          'pages:',
          bookshopFeedPage('changelog', '/changelog', 'true'),
          bookshopFeedPage('journal', '/journal', '{ path: /feed.xml }'),
          '',
        ].join('\n')
      )

      // THEN: it is refused too
      expect(defaultAddress.exitCode, defaultAddress.stdout).toBe(1)
      expect(defaultAddress.stderr).toContain(
        'Pages "changelog" and "journal" both publish a feed at /feed.xml'
      )

      // GIVEN (control): each feed at an address of its own
      // WHEN: the developer validates that site
      const distinct = await validateAppYaml(
        [
          'name: corner-bookshop',
          'pages:',
          bookshopFeedPage('changelog', '/changelog', 'true'),
          bookshopFeedPage('journal', '/journal', '{ path: /journal/feed.xml }'),
          '',
        ].join('\n')
      )

      // THEN: it passes
      expect(distinct.exitCode, distinct.stderr).toBe(0)

      // GIVEN (control): two pages declaring rss with no path: the first public one builds
      // /feed.xml
      // WHEN: the developer validates that site
      const bothDefault = await validateAppYaml(
        [
          'name: corner-bookshop',
          'pages:',
          bookshopFeedPage('changelog', '/changelog', 'true'),
          bookshopFeedPage('journal', '/journal', 'true'),
          '',
        ].join('\n')
      )

      // THEN: it still passes, unchanged
      expect(bothDefault.exitCode, bothDefault.stderr).toBe(0)
    }
  )

  test(
    'APP-PAGES-PUBLISHING-041: the feed of a markdown file whose real location is outside the project folder answers 404, as when the file does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two pages publishing the feed of a linked markdown file, one
      //        leading to a file of the project, one to a neighbouring folder
      // WHEN: a feed reader requests each feed
      // THEN: the first is served with its entry; the second answers 404
      await expectLinkedChangelogFeedInsideProjectOnly(startServerWithSchema, request)
    }
  )
})
