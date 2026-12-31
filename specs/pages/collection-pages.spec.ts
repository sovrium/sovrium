/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Collection Pages
 *
 * Source: docs/user-stories/as-developer/pages/collection-pages.md
 * User Story: US-PAGES-COLLECTION-PAGES
 *
 *   Each sub-story keeps its own nested describe + its own schema
 *   constant — they intentionally diverge (different tables, pages, meta,
 *   pagination, navigation) so a single shared schema is not feasible.
 */

// ════════════════════════════════════════════════════════════════════════════
// Shared seed helpers (one per sub-story)
// ════════════════════════════════════════════════════════════════════════════

// Definition (sub-story 1): drafts + published, varied authors, full body.
const seedDefinitionPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, excerpt, cover_image, status, published_at, author)
     VALUES
       ('My First Post', 'my-first-post', 'Hello world', 'First excerpt', 'https://example.com/cover-1.jpg', 'published', '2025-01-15T10:00:00Z', 'Alice'),
       ('Second Post', 'second-post', 'More content', 'Second excerpt', 'https://example.com/cover-2.jpg', 'published', '2025-01-20T10:00:00Z', 'Bob'),
       ('Test Post', 'test-post', 'Test body', 'Test excerpt', 'https://example.com/cover-3.jpg', 'published', '2025-01-25T10:00:00Z', 'Carol'),
       ('Draft Post', 'draft-post-slug', 'Draft body', 'Draft excerpt', 'https://example.com/cover-4.jpg', 'draft', '2025-01-30T10:00:00Z', 'Dave')`
  )
}

// Listing (sub-story 2): 3 published with varied published_at + 1 draft.
const seedListingPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, excerpt, cover_image, status, published_at, author)
     VALUES
       ('Newest Published Post', 'newest-published', 'Most recent published excerpt', 'https://example.com/cover-1.jpg', 'published', '2025-03-15T10:00:00Z', 'Alice'),
       ('Middle Published Post', 'middle-published', 'Middle published excerpt', 'https://example.com/cover-2.jpg', 'published', '2025-02-15T10:00:00Z', 'Bob'),
       ('Oldest Published Post', 'oldest-published', 'Oldest published excerpt', 'https://example.com/cover-3.jpg', 'published', '2025-01-15T10:00:00Z', 'Carol'),
       ('Draft Post That Should Not Appear', 'hidden-draft', 'Draft excerpt that must be filtered', 'https://example.com/cover-4.jpg', 'draft', '2025-04-01T10:00:00Z', 'Dave')`
  )
}

// SEO (sub-story 3): single rich post with all SEO fields populated.
const seedSeoPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, excerpt, cover_image, body, status, published_at, author)
     VALUES
       ('Test Post', 'test-post', 'A short summary used for description and OG description.',
        'https://example.com/cover-test.jpg', 'Body content here', 'published',
        '2025-06-15T10:00:00Z', 'Carol')`
  )
}

// Prev/Next (sub-story 4): 3 published posts in chronological insertion order
// so the natural `id ASC` order makes first → second → third the chain.
const seedPrevNextPosts = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug, body, status, published_at)
     VALUES
       ('First Post', 'first-post', 'Body 1', 'published', '2025-01-10T10:00:00Z'),
       ('Second Post', 'second-post', 'Body 2', 'published', '2025-01-15T10:00:00Z'),
       ('Third Post', 'third-post', 'Body 3', 'published', '2025-01-20T10:00:00Z')`
  )
}

// ════════════════════════════════════════════════════════════════════════════
// Shared schema constants
// ════════════════════════════════════════════════════════════════════════════

const definitionPostsTable = {
  name: 'posts',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
    { name: 'body', type: 'rich-text' },
    { name: 'excerpt', type: 'single-line-text' },
    { name: 'cover_image', type: 'url' },
    { name: 'status', type: 'single-select', options: ['draft', 'published', 'archived'] },
    { name: 'published_at', type: 'datetime' },
    { name: 'author', type: 'single-line-text' },
  ],
  unique: [{ fields: ['slug'] }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/**
 * APP-PAGES-COLLECTION-024 — a soft-deleted record is gone from its page, the
 * way an unknown slug is.
 */
const expectSoftDeletedPostAnswers404 = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  await executeQuery(`UPDATE "posts" SET deleted_at = CURRENT_TIMESTAMP WHERE slug = 'second-post'`)
  // Control: a live post still renders
  expect((await request.get('/blog/my-first-post')).status()).toBe(200)
  expect((await request.get('/blog/second-post')).status()).toBe(404)
}

const definitionSchema = {
  name: 'collection-app',
  tables: [definitionPostsTable],
  pages: [
    {
      id: '10',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      meta: { title: '$record.title - My Blog', description: '$record.excerpt' },
      components: [
        {
          type: 'container',
          element: 'article',
          children: [
            { type: 'text', element: 'h1', content: '$record.title' },
            {
              type: 'text',
              element: 'p',
              content: 'By $record.author | Published $record.published_at',
            },
            { type: 'text', element: 'pre', content: '$record.body' },
          ],
        },
      ],
    },
  ],
} as const

const listingPostsTable = {
  name: 'posts',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
    { name: 'excerpt', type: 'single-line-text' },
    { name: 'cover_image', type: 'url' },
    { name: 'status', type: 'single-select', options: ['draft', 'published'] },
    { name: 'published_at', type: 'datetime' },
    { name: 'author', type: 'single-line-text' },
  ],
  unique: [{ fields: ['slug'] }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

const listingSchema = {
  name: 'listing-app',
  tables: [listingPostsTable],
  pages: [
    {
      id: '20',
      name: 'blog',
      path: '/blog',
      meta: {
        lang: 'en-US',
        title: 'Blog - My Site',
        description: 'Latest articles and updates',
      },
      components: [
        { type: 'text', element: 'h1', content: 'Blog' },
        {
          type: 'list',
          props: { id: 'posts-list' },
          dataSource: {
            table: 'posts',
            filter: [{ field: 'status', operator: 'eq', value: 'published' }],
            sort: [{ field: 'published_at', direction: 'desc' }],
            pagination: { pageSize: 2, style: 'numbered' },
          },
          children: [
            {
              type: 'card',
              props: { className: 'post-card' },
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
                { type: 'text', element: 'p', content: '$record.excerpt' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** A post title written to end a quoted script string and run a statement of its own. */
const SCRIPT_BREAKING_TITLE = "Sail'; window.__pwned = true; //"

/**
 * A blog post page whose meta names `$record.title` in its title (text), in an
 * analytics init script and in a custom style element (code the author wrote).
 */
const scriptMetaSchema = {
  name: 'script-meta-collection-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'excerpt', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      meta: {
        title: '$record.title - My Blog',
        description: '$record.excerpt',
        analytics: {
          providers: [
            {
              name: 'plausible',
              enabled: true,
              initScript: "window.__postTitle = '$record.title'",
            },
          ],
        },
        customElements: [
          { type: 'style', content: '.post-banner { color: rgb(1, 2, 3) } /* $record.title */' },
        ],
      },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

const seoSchema = {
  name: 'seo-collection-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'excerpt', type: 'single-line-text' },
        { name: 'cover_image', type: 'url' },
        { name: 'body', type: 'rich-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
        { name: 'published_at', type: 'datetime' },
        { name: 'author', type: 'single-line-text' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '10',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      meta: {
        title: '$record.title - My Blog',
        description: '$record.excerpt',
        openGraph: {
          title: '$record.title',
          description: '$record.excerpt',
          image: '$record.cover_image',
          type: 'article',
        },
        canonical: 'https://myblog.example/blog/$record.slug',
        structuredData: [
          {
            type: 'Article',
            properties: {
              headline: '$record.title',
              description: '$record.excerpt',
              image: '$record.cover_image',
              datePublished: '$record.published_at',
              author: { type: 'Person', properties: { name: '$record.author' } },
            },
          },
        ],
      },
      components: [
        {
          type: 'container',
          element: 'article',
          children: [
            { type: 'text', element: 'h1', content: '$record.title' },
            { type: 'text', element: 'pre', content: '$record.body' },
          ],
        },
      ],
    },
  ],
} as const

const prevNextSchema = {
  name: 'prevnext-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
        { name: 'published_at', type: 'datetime' },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '10',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
      components: [
        {
          type: 'container',
          element: 'article',
          children: [
            { type: 'text', element: 'h1', content: '$record.title' },
            { type: 'text', element: 'p', content: '$record.body' },
          ],
        },
        {
          type: 'container',
          element: 'nav',
          props: { className: 'flex justify-between border-t pt-8 mt-12' },
          children: [
            {
              type: 'link',
              props: { href: '/blog/$collection.previous.slug' },
              content: '$collection.previous.title',
            },
            {
              type: 'link',
              props: { href: '/blog/$collection.next.slug' },
              content: '$collection.next.title',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The regression's one blog: the listing page of sub-story 2 beside a post
 * page carrying the SEO meta of sub-story 3, the script and style meta of
 * APP-PAGES-COLLECTION-043 and the previous/next navigation of sub-story 4,
 * over the one `posts` table all four read. Each sub-story keeps its own rows:
 * the regression empties the table between them instead of rebooting.
 */
const blogRegressionSchema = {
  name: 'blog-regression-app',
  tables: seoSchema.tables,
  pages: [
    listingSchema.pages[0],
    {
      ...seoSchema.pages[0],
      meta: {
        ...seoSchema.pages[0].meta,
        analytics: scriptMetaSchema.pages[0].meta.analytics,
        customElements: scriptMetaSchema.pages[0].meta.customElements,
      },
      components: [...seoSchema.pages[0].components, prevNextSchema.pages[0].components[1]],
    },
  ],
} as const

/**
 * APP-PAGES-COLLECTION-044 — a reading list whose page writes a neighbouring
 * chapter's title into its own markup: a "next up" teaser and a "back to"
 * line. The titles are whatever was stored, so they stand for any value a
 * writer chose.
 */
const readingListSchema = {
  name: 'reading-list',
  tables: [
    {
      name: 'chapters',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      id: '44',
      name: 'chapter',
      path: '/reading/:slug',
      collection: { table: 'chapters', slugField: 'slug' },
      components: [
        {
          type: 'container' as const,
          element: 'nav' as const,
          children: [
            {
              type: 'container' as const,
              element: 'div' as const,
              props: { 'data-testid': 'next-as-text' },
              content: '$collection.next.title',
            },
            {
              type: 'container' as const,
              element: 'div' as const,
              props: { 'data-testid': 'next-in-markup' },
              content: '<p>Up next: <strong>$collection.next.title</strong></p>',
            },
            {
              type: 'container' as const,
              element: 'div' as const,
              props: { 'data-testid': 'previous-in-markup' },
              content: '<p>Back to <em>$collection.previous.title</em></p>',
            },
          ],
        },
      ],
    },
  ],
} as const

/** A neighbour's title carrying markup, beside two ordinary titles. */
const NEIGHBOUR_TITLE_WITH_MARKUP = '<img src="x" onerror="window.__neighbourMarkup=1">Epilogue'

const seedReadingList = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "chapters" (id, title, slug)
     VALUES
       (1, '<b onmouseover="window.__neighbourMarkup=2">Prologue</b>', 'prologue'),
       (2, 'The Middle', 'the-middle'),
       (3, '${NEIGHBOUR_TITLE_WITH_MARKUP}', 'epilogue')`
  )
}

/**
 * APP-PAGES-COLLECTION-028..030 — a course platform. Lessons belong to a
 * course; each reader's completions are her own rows of `completions`. The
 * lesson page is scoped to its course and resumes on the reader's first lesson
 * with no completion. A draft lesson is hidden from every reader by the read
 * rule, so it stands for "a record she may not read".
 */
const courseLessonsSchema = {
  name: 'course-platform',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'courses',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'lessons',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'course',
          type: 'relationship' as const,
          relatedTable: 'courses',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published'],
        },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
    },
    {
      id: 3,
      name: 'completions',
      fields: [
        {
          id: 1,
          name: 'lesson',
          type: 'relationship' as const,
          relatedTable: 'lessons',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'member', type: 'user' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      id: '40',
      name: 'lesson',
      path: '/lessons/:slug',
      access: 'authenticated' as const,
      collection: {
        table: 'lessons',
        slugField: 'slug',
        scope: 'course',
        resume: { table: 'completions', link: 'lesson', user: 'member' },
      },
      meta: { lang: 'en-US', title: '$record.title', description: 'A lesson of the course' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'link' as const,
          props: { href: '/lessons/$collection.resume.slug' },
          content: 'Resume: $collection.resume.title',
        },
        {
          type: 'container' as const,
          element: 'nav' as const,
          props: { 'aria-label': 'Lesson navigation' },
          children: [
            {
              type: 'link' as const,
              props: { href: '/lessons/$collection.previous.slug' },
              content: '$collection.previous.title',
            },
            {
              type: 'link' as const,
              props: { href: '/lessons/$collection.next.slug' },
              content: '$collection.next.title',
            },
          ],
        },
      ],
    },
  ],
}

/** Two courses: four lessons of "Data modelling" (ids 1-4), two of "Writing for the web" (5-6). */
const COURSE_LESSON_ROWS = [
  "INSERT INTO courses (id, title) VALUES (1, 'Data modelling'), (2, 'Writing for the web')",
  `INSERT INTO lessons (id, title, slug, course, status) VALUES
     (1, 'Collect the questions', 'collect-the-questions', 1, 'published'),
     (2, 'Draw the model', 'draw-the-model', 1, 'published'),
     (3, 'Pick field types', 'pick-field-types', 1, 'published'),
     (4, 'Name your tables', 'name-your-tables', 1, 'published'),
     (5, 'Plan the homepage', 'plan-the-homepage', 2, 'published'),
     (6, 'Write the headline', 'write-the-headline', 2, 'published')`,
]

const LEARNER_ADA = { email: 'ada@learn.example', password: 'AdaLearns123!', name: 'Ada Lovelace' }
const LEARNER_GRACE = {
  email: 'grace@learn.example',
  password: 'GraceLearns123!',
  name: 'Grace Hopper',
}
const LEARNER_LINUS = {
  email: 'linus@learn.example',
  password: 'LinusLearns123!',
  name: 'Linus Pauling',
}

/** Record, as the signed-in reader `memberId`, that she completed each lesson of `lessonIds`. */
const completeLessons = async (
  request: APIRequestContext,
  memberId: string,
  lessonIds: readonly number[]
): Promise<void> => {
  for (const lesson of lessonIds) {
    const response = await request.post('/api/tables/completions/records', {
      data: { fields: { lesson, member: memberId } },
    })
    expect(response.status(), await response.text()).toBe(201)
  }
}

/**
 * APP-PAGES-COLLECTION-025 — a help centre publishes an article only while it
 * has no pending edits. `pending_edits` is a JSON field, and the collection
 * filter reads its emptiness by the one rule every surface shares: missing,
 * NULL, `''`, `[]` and `{}` are empty, nothing else is.
 */
const helpCentreSchema = {
  name: 'help-centre-app',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'slug', type: 'single-line-text' },
        { id: 3, name: 'pending_edits', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '30',
      name: 'help-article',
      path: '/help/:slug',
      collection: {
        table: 'articles',
        slugField: 'slug',
        filter: [{ field: 'pending_edits', operator: 'isEmpty' }],
      },
      meta: { title: '$record.title - Help', description: 'Help centre article' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

/** One article per boundary, inserted raw so each spelling is exact. */
const seedHelpArticles = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "articles" (title, slug, pending_edits)
     VALUES
       ('Reset your password', 'reset-password', '{}'),
       ('Change your plan', 'change-plan', '[]'),
       ('Invite a teammate', 'invite-teammate', NULL),
       ('Close your account', 'close-account', '{"title": null}'),
       ('Export your data', 'export-data', '[null]')`
  )
}

/** The pages the help centre publishes, and the ones it withholds. */
const expectHelpCentreReadsTheOneEmptyRule = async (
  request: APIRequestContext,
  dialect: 'postgres' | 'sqlite' = 'postgres'
) => {
  // NULL, `[]` and `{}` are empty: the article has no pending edits and
  // renders. NULL comes first, the positive control that the page is served
  for (const slug of ['invite-teammate', 'change-plan', 'reset-password']) {
    const response = await request.get(`/help/${slug}`)
    expect(response.status(), `${dialect} ${slug}`).toBe(200)
  }
  expect(await (await request.get('/help/reset-password')).text(), dialect).toContain(
    'Reset your password'
  )
  // an object whose key holds null, and a list holding a null, are values
  for (const slug of ['close-account', 'export-data']) {
    expect((await request.get(`/help/${slug}`)).status(), `${dialect} ${slug}`).toBe(404)
  }
}

// ════════════════════════════════════════════════════════════════════════════
// US-PAGES-COLLECTION-PAGES: Collection Pages
// ════════════════════════════════════════════════════════════════════════════

/** A served page with its per-request tokens blanked, so two answers compare. */
async function servedPage(
  request: APIRequestContext,
  path: string
): Promise<{ readonly status: number; readonly body: string }> {
  const response = await request.get(path)
  const body = (await response.text()).replace(/nonce="[^"]*"/g, 'nonce=""')
  return { status: response.status(), body }
}

/**
 * The zero-config collection walk (`DATABASE_URL` unset, the self-hosted default), run as a step of
 * the file's regression, which is what CI runs. The `APP-PAGES-COLLECTION-SQLITE-002` @spec test
 * keeps the same walk inline: a @spec body carries its own assertions. See the block above that
 * test for why it exists apart from `-SQLITE-001`.
 */
const walkZeroConfigCollection = async ({
  startServerWithSchema,
  page,
  request,
}: {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
  readonly request: APIRequestContext
}): Promise<void> => {
  // GIVEN: An app booted the way every self-hosted binary boots by default —
  // no DATABASE_URL at all — with a `posts` collection page bound to `slug`.
  // No `collection.filter` is declared, so a 404 can only mean the slug
  // lookup itself failed to find the row (nothing else can reject it).
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dataDir = join(
    tmpdir(),
    `sovrium_zeroconf_${String(Date.now())}_${Math.random().toString(36).slice(2)}`
  )

  await startServerWithSchema(
    {
      name: 'zero-config-collection',
      tables: [definitionPostsTable],
      pages: [
        {
          id: '10',
          name: 'blog-post',
          path: '/blog/:slug',
          collection: { table: 'posts', slugField: 'slug' },
          meta: { title: '$record.title - Zero Config Blog' },
          components: [
            {
              type: 'container',
              element: 'article',
              children: [
                { type: 'text', element: 'h1', content: '$record.title' },
                { type: 'text', element: 'p', content: 'By $record.author' },
              ],
            },
          ],
        },
      ],
    },
    { rawDatabaseUrl: '', env: { SOVRIUM_DATA_DIR: dataDir } }
  )

  // WHEN: A record is created through the records API, which reaches the
  // database by a DIFFERENT path than the page renderer's
  // DataSourceRepository.
  const createResponse = await request.post('/api/tables/posts/records', {
    data: {
      title: 'Zero Config Post',
      slug: 'zero-config-post',
      body: 'Body stored on the zero-config SQLite database',
      author: 'Alice',
      status: 'published',
    },
  })

  // THEN (positive control): the write path works on the zero-config engine.
  // This is what makes the assertion below unambiguous — if the page 404s
  // while these pass, the database, the table, the row and the slug value
  // are all provably fine, so only the DataSourceRepository read can be at
  // fault. Without this control a 404 could equally mean "boot failed" or
  // "row never landed".
  expect(createResponse.status()).toBe(201)

  const readResponse = await request.get('/api/tables/posts/records')
  expect(readResponse.status()).toBe(200)
  const listed = (await readResponse.json()) as {
    records: { fields: { slug: string; author: string } }[]
  }
  expect(listed.records.map((r) => r.fields.slug)).toContain('zero-config-post')
  expect(listed.records[0]?.fields.author).toBe('Alice')

  // THEN: the collection page resolves that same row and substitutes its
  // fields into the SSR'd HTML.
  const pageResponse = await page.goto('/blog/zero-config-post')
  expect(pageResponse?.status()).toBe(200)
  await expect(page.locator('h1')).toHaveText('Zero Config Post')
  await expect(page.locator('article p')).toContainText('Alice')
}

test.describe('US-PAGES-COLLECTION-PAGES: Collection Pages', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // Sub-story 1: Collection Page Definition
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Collection Page Definition', () => {
    test(
      'APP-PAGES-COLLECTION-001: collection.table names the source table for record generation',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a collection page referencing the "posts" table
        // WHEN: the schema is loaded and the server is up
        await startServerWithSchema(definitionSchema)
        // THEN: the server starts without errors (collection.table is valid)
        // and the engine-managed posts table is reachable via its records API
        const tablesResponse = await request.get('/api/tables/posts/records')
        expect([200, 401]).toContain(tablesResponse.status())
      }
    )

    test(
      'APP-PAGES-COLLECTION-002: collection.slugField determines which field maps to the URL parameter',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with slugField: 'slug' and a matching record
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: visiting a URL with a valid slug
        await page.goto('/blog/my-first-post')
        // THEN: the correct record is resolved and the title is rendered
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('My First Post')
      }
    )

    test(
      'APP-PAGES-COLLECTION-003: path must contain a dynamic parameter matching the slugField',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a collection page with path /blog/:slug matching slugField 'slug'
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: the dynamic :slug parameter is exercised at runtime
        const res = await request.get('/blog/my-first-post')
        // THEN: the dynamic segment resolves to the matching record (200)
        expect(res.status()).toBe(200)
      }
    )

    test(
      'APP-PAGES-COLLECTION-004: one page config generates N routes (one per matching record)',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: multiple published posts exist
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: requesting different slugs
        const res1 = await request.get('/blog/my-first-post')
        const res2 = await request.get('/blog/second-post')
        // THEN: each slug resolves to its own 200 page
        expect(res1.status()).toBe(200)
        expect(res2.status()).toBe(200)
        // AND: each page renders with content from its specific record
        expect(await res1.text()).toContain('My First Post')
        expect(await res2.text()).toContain('Second Post')
      }
    )

    test(
      'APP-PAGES-COLLECTION-005: $record.* variable is available in components, meta, and children',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page using $record.title and $record.author
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: visiting a published post
        await page.goto('/blog/test-post')
        // THEN: $record.* in components is resolved (heading, byline, body)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Test Post')
        await expect(page.locator('article p')).toContainText('By Carol')
        await expect(page.locator('article pre')).toContainText('Test body')
        // AND: $record.* in <meta> resolves per-record (title)
        await expect(page).toHaveTitle('Test Post - My Blog')
      }
    )

    test(
      'APP-PAGES-COLLECTION-006: non-existent slug returns 404 response',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a collection page configured for posts (with seeded data so this isn't a no-data fluke)
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: requesting a slug that does not exist in the database
        const response = await request.get('/blog/nonexistent-post-slug-xyz')
        // THEN: a 404 response is returned
        expect(response.status()).toBe(404)
      }
    )

    test(
      'APP-PAGES-COLLECTION-024: a soft-deleted record page answers 404, as an unknown slug does',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the blog with its published posts, one of which is then deleted
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: the deleted post's address is requested
        // THEN: it answers 404 while a live post still renders
        await expectSoftDeletedPostAnswers404(request, executeQuery)
      }
    )

    test(
      'APP-PAGES-COLLECTION-007: collection.filter limits which records generate pages',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a collection with filter: status eq published, and a draft post with slug 'draft-post-slug'
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
        // WHEN: requesting a draft post's slug
        const response = await request.get('/blog/draft-post-slug')
        // THEN: the draft post is filtered out and returns 404
        expect(response.status()).toBe(404)
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Sub-story 2: Collection Listing
  //
  // Architecture notes — collection LISTING reuses the existing dataSource
  // pipeline from US-PAGES-DATA-COMPONENTS-DATA-BINDING-001/003 (see
  // specs/pages/data-components/data-binding/{table,pagination}.spec.ts):
  //   - `type: 'list'` is the canonical data-bound rendering primitive (the
  //     `list` component is the only one that emits pagination UI; container
  //     does not — see render/registry/special-components.tsx).
  //   - `dataSource.filter[]` and `dataSource.sort[]` are reused as-is.
  //   - Per-record `$record.*` token substitution is reused via
  //     `expandDataSourceChildren` in data-source-rows.ts (each record
  //     wraps its child template in `<li>` with substituted props/content).
  //   - The `card` child template (a CONTAINER_TYPE) is allowed inside list
  //     children and gets `$record.*` substitution recursively.
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Collection Listing', () => {
    test(
      'APP-PAGES-COLLECTION-008: listing page uses dataSource to display all published records',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: published posts exist in the database
        await startServerWithSchema(listingSchema)
        await seedListingPosts(executeQuery)

        // WHEN: a visitor navigates to the blog listing
        await page.goto('/blog')

        // THEN: the page heading is visible AND every published post title
        //       is rendered as a card in the list
        await expect(page.getByRole('heading', { level: 1, name: 'Blog' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Newest Published Post' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Middle Published Post' })).toBeVisible()
        // Page 1 is paginated to 2 records — the third published post lands
        // on page 2, so it is NOT visible on the first page.
      }
    )

    test(
      'APP-PAGES-COLLECTION-009: links to detail pages use /blog/$record.slug pattern',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a blog listing with published posts
        await startServerWithSchema(listingSchema)
        await seedListingPosts(executeQuery)

        // WHEN: the listing page renders
        await page.goto('/blog')

        // THEN: each post card has a link with href /blog/<slug> (the
        //       $record.slug token resolved server-side per record)
        const newestLink = page.getByRole('link', { name: 'Newest Published Post' })
        await expect(newestLink).toHaveAttribute('href', '/blog/newest-published')

        const middleLink = page.getByRole('link', { name: 'Middle Published Post' })
        await expect(middleLink).toHaveAttribute('href', '/blog/middle-published')
      }
    )

    test(
      'APP-PAGES-COLLECTION-010: pagination on list page supports numbered, loadMore, infinite styles',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a blog listing with numbered pagination and more posts than pageSize
        await startServerWithSchema(listingSchema)
        await seedListingPosts(executeQuery)

        // WHEN: the listing page renders
        await page.goto('/blog')

        // THEN: numbered pagination controls are visible — `<nav
        //       aria-label="pagination">` with a numbered page link per page,
        //       drawn by the server.
        //       3 published rows / pageSize 2 = 2 pages.
        const pagination = page.getByRole('navigation', { name: 'pagination' })
        await expect(pagination).toBeVisible()
        await expect(pagination.getByRole('link', { name: '1', exact: true })).toBeVisible()
        await expect(pagination.getByRole('link', { name: '2', exact: true })).toBeVisible()
      }
    )

    test(
      'APP-PAGES-COLLECTION-011: listing respects dataSource.filter to show only matching records',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: both draft and published posts exist
        await startServerWithSchema(listingSchema)
        await seedListingPosts(executeQuery)

        // WHEN: the listing page renders with filter: status eq published
        await page.goto('/blog')

        // THEN: only published posts appear; the draft post (whose title
        //       includes the deliberate marker "That Should Not Appear")
        //       is filtered out server-side by `status eq published`.
        await expect(page.getByText('Draft Post That Should Not Appear')).toBeHidden()
        await expect(
          page.getByRole('link', { name: 'Draft Post That Should Not Appear' })
        ).toHaveCount(0)
      }
    )

    test(
      'APP-PAGES-COLLECTION-012: listing respects dataSource.sort for record ordering',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: multiple published posts with different published_at dates
        await startServerWithSchema(listingSchema)
        await seedListingPosts(executeQuery)

        // WHEN: the listing page renders with sort: published_at desc
        await page.goto('/blog')

        // THEN: the most recently published post (March 15) appears before
        //       the older one (Feb 15) — sort is applied server-side via
        //       buildListQueryOptions in data-source-modes.ts.
        // First page is sized to 2 rows; sort desc by published_at puts
        // 'Newest' before 'Middle'. 'Oldest' is on page 2 by design.
        await expect(page.locator('#posts-list h2 a')).toHaveText([
          'Newest Published Post',
          'Middle Published Post',
        ])
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Sub-story 3: Dynamic SEO for Collections
  //
  // SEO concerns covered, beyond the basic meta substitution that resolves `$record.*` in
  // `meta.title`/`description`/`keywords`:
  //   - `meta.openGraph.{title,description,image,...}` — per-record social
  //     sharing previews on Facebook/LinkedIn.
  //   - `meta.canonical` — per-record canonical URL preventing duplicate
  //     content penalties when the same record is reachable via multiple
  //     URLs (categories, tags, etc.).
  //   - `meta.structuredData` (tagged-entry array format) — per-record
  //     JSON-LD `<script>` payloads that feed Google's rich-result cards
  //     (Article schema with headline, datePublished, author, image).
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Dynamic SEO for Collections', () => {
    test(
      'APP-PAGES-COLLECTION-013: meta.title resolves $record.* variables per record',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with meta.title using $record.title
        await startServerWithSchema(seoSchema)
        await seedSeoPosts(executeQuery)

        // WHEN: visiting a published post
        await page.goto('/blog/test-post')

        // THEN: the <title> tag contains the resolved record title
        const title = await page.title()
        expect(title).toContain('Test Post')
        expect(title).toContain('My Blog')
      }
    )

    test(
      'APP-PAGES-COLLECTION-014: meta.description resolves $record.* variables per record',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with meta.description using $record.excerpt
        await startServerWithSchema(seoSchema)
        await seedSeoPosts(executeQuery)

        // WHEN: visiting a published post
        await page.goto('/blog/test-post')

        // THEN: the <meta name="description"> tag contains the resolved excerpt
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          /short summary/
        )
      }
    )

    test(
      'APP-PAGES-COLLECTION-015: meta.openGraph.image resolves $record.* for social sharing previews',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with OpenGraph image using $record.cover_image
        await startServerWithSchema(seoSchema)
        await seedSeoPosts(executeQuery)

        // WHEN: visiting a published post
        await page.goto('/blog/test-post')

        // THEN: the og:image meta tag is present with a resolved URL
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          'https://example.com/cover-test.jpg'
        )
        // AND: og:title is also substituted
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Test Post'
        )
      }
    )

    test(
      'APP-PAGES-COLLECTION-016: meta.structuredData generates JSON-LD Article schema from record fields',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with structuredData of type Article
        await startServerWithSchema(seoSchema)
        await seedSeoPosts(executeQuery)

        // WHEN: visiting a published post
        await page.goto('/blog/test-post')

        // THEN: a JSON-LD script tag is present with Article schema
        const ldScript = await page.locator('script[type="application/ld+json"]').textContent()
        expect(ldScript ?? '').toMatch(/"@type"\s*:\s*"Article"/)
        // AND: per-record headline is substituted from $record.title
        expect(ldScript ?? '').toMatch(/"headline"\s*:\s*"Test Post"/)
        // AND: nested Person author is expanded with $record.author
        expect(ldScript ?? '').toMatch(/"@type"\s*:\s*"Person"/)
        expect(ldScript ?? '').toMatch(/"name"\s*:\s*"Carol"/)
      }
    )

    test(
      'APP-PAGES-COLLECTION-017: meta.canonical generates unique canonical URL per record',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a collection page with canonical using $record.slug
        await startServerWithSchema(seoSchema)
        await seedSeoPosts(executeQuery)

        // WHEN: visiting a published post with slug "test-post"
        await page.goto('/blog/test-post')

        // THEN: the canonical link contains the fully-resolved per-record URL
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://myblog.example/blog/test-post'
        )
      }
    )

    test(
      'APP-PAGES-COLLECTION-043: a record value fills the page title but is never written into a script or a style the page meta declares',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a blog post page whose meta names the post title in its <title>,
        // in an analytics init script and in a custom style element, and a post
        // whose title would end a quoted script string
        await startServerWithSchema(scriptMetaSchema)
        await executeQuery(
          `INSERT INTO "posts" (title, slug, excerpt, status)
           VALUES ('${SCRIPT_BREAKING_TITLE.replaceAll("'", "''")}', 'quoted-post',
                   'A post whose title carries a quote.', 'published')`
        )

        // WHEN: a visitor opens the post
        await page.goto('/blog/quoted-post')

        // THEN: the title, which is text, carries the record value (the control)
        await expect(page).toHaveTitle(`${SCRIPT_BREAKING_TITLE} - My Blog`)

        // AND: the init script ran as its author wrote it, its reference left
        // unfilled, and the title ran no statement of its own
        const globals = await page.evaluate(() => {
          const w = window as unknown as Record<string, unknown>
          return { postTitle: w['__postTitle'], pwned: w['__pwned'] }
        })
        expect(globals).toEqual({ postTitle: '$record.title', pwned: undefined })

        // AND: the declared style keeps its reference unfilled too
        const styles = await page
          .locator('head style')
          .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
        expect(styles.filter((css) => css.includes('.post-banner'))).toEqual([
          '.post-banner { color: rgb(1, 2, 3) } /* $record.title */',
        ])
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Sub-story 4: Collection Pagination (Prev/Next)
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Collection Pagination (Prev/Next)', () => {
    test(
      'APP-PAGES-COLLECTION-018: $collection.previous resolves to the previous record in sort order',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: three published posts in chronological order
        await startServerWithSchema(prevNextSchema)
        await seedPrevNextPosts(executeQuery)

        // WHEN: visiting the middle post
        await page.goto('/blog/second-post')

        // THEN: a link to the previous post is rendered with the previous title
        const prevLink = page.locator('nav a[href="/blog/first-post"]')
        await expect(prevLink).toBeVisible()
        await expect(prevLink).toHaveText('First Post')
      }
    )

    test(
      'APP-PAGES-COLLECTION-019: $collection.next resolves to the next record in sort order',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: three published posts in chronological order
        await startServerWithSchema(prevNextSchema)
        await seedPrevNextPosts(executeQuery)

        // WHEN: visiting the middle post
        await page.goto('/blog/second-post')

        // THEN: a link to the next post is rendered with the next title
        const nextLink = page.locator('nav a[href="/blog/third-post"]')
        await expect(nextLink).toBeVisible()
        await expect(nextLink).toHaveText('Third Post')
      }
    )

    test(
      'APP-PAGES-COLLECTION-020: first record has $collection.previous as null (link not rendered)',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: the first post in the collection (oldest in id ASC order)
        await startServerWithSchema(prevNextSchema)
        await seedPrevNextPosts(executeQuery)

        // WHEN: visiting the first post
        await page.goto('/blog/first-post')

        // THEN: no previous link is rendered (only the next link to second-post)
        const navLinks = page.locator('nav a')
        await expect(navLinks).toHaveCount(1)
        await expect(navLinks.first()).toHaveAttribute('href', '/blog/second-post')
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Record values written into the page's own markup
  //
  // A page template is the author's; the values substituted into it are the
  // records', and a record's values are whatever a writer stored, so they are
  // shown as text.
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Record values in page markup', () => {
    test(
      'APP-PAGES-COLLECTION-044: a neighbouring record’s values are shown as text, whether the template naming $collection.previous or $collection.next is text or markup',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a reading list whose first and last chapters have titles carrying markup
        await startServerWithSchema(readingListSchema)
        await seedReadingList(executeQuery)

        // WHEN: a reader opens the middle chapter, between the two
        await page.goto('/reading/the-middle')

        // THEN: the next chapter's title, written into a text template, reads as
        // the characters that were stored, and builds no element
        const asText = page.getByTestId('next-as-text')
        await expect(asText).toHaveText(NEIGHBOUR_TITLE_WITH_MARKUP)
        await expect(asText.locator('img')).toHaveCount(0)

        // THEN: written into the author's markup, the title fills the author's
        // <strong> as text and adds no element of its own
        const inMarkup = page.getByTestId('next-in-markup')
        await expect(inMarkup.locator('strong')).toHaveText(NEIGHBOUR_TITLE_WITH_MARKUP)
        await expect(inMarkup.locator('img')).toHaveCount(0)

        // THEN: the previous chapter's title is shown the same way
        const previous = page.getByTestId('previous-in-markup')
        await expect(previous.locator('em')).toHaveText(
          '<b onmouseover="window.__neighbourMarkup=2">Prologue</b>'
        )
        await expect(previous.locator('b')).toHaveCount(0)

        // THEN: nothing a title carried ever ran
        await previous.hover()
        expect(
          await page.evaluate(() => (window as { __neighbourMarkup?: number }).__neighbourMarkup)
        ).toBeUndefined()
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Sub-story 6: Scope and resume
  //
  // A lesson page's Previous and Next must stay inside the lesson's course
  // (`collection.scope: course`), and a Resume link must lead to the first
  // lesson of the course the reader has not completed (`collection.resume`,
  // reading her own rows of `completions`). The collection's order is the
  // table's id order, so the seed's ids ARE the course order.
  // ──────────────────────────────────────────────────────────────────────────

  test.describe('Collection scope and resume', () => {
    test(
      'APP-PAGES-COLLECTION-028: with collection.scope, previous and next stay among the records sharing the current record’s scope field, so the last lesson of a course has no next and the first of the next course no previous',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: two courses of lessons, the lesson page scoped to its course
        await startServerWithSchema(courseLessonsSchema)
        await executeQuery(COURSE_LESSON_ROWS)
        await createAuthenticatedMember(LEARNER_ADA)

        // WHEN: the reader opens the last lesson of "Data modelling"
        await page.goto('/lessons/name-your-tables')

        // THEN: Previous leads to the lesson before it in the same course …
        const nav = page.getByRole('navigation', { name: 'Lesson navigation' })
        await expect(nav.getByRole('link', { name: 'Pick field types' })).toHaveAttribute(
          'href',
          '/lessons/pick-field-types'
        )

        // … and there is no Next: the following lesson by id belongs to
        // another course, and the page offers no link into it
        await expect(nav.getByRole('link')).toHaveCount(1)
        await expect(nav.getByRole('link', { name: 'Plan the homepage' })).toHaveCount(0)

        // WHEN: the reader opens the first lesson of "Writing for the web"
        await page.goto('/lessons/plan-the-homepage')

        // THEN: there is no Previous pointing back into "Data modelling", and
        // Next leads to the second lesson of the same course
        const nextCourseNav = page.getByRole('navigation', { name: 'Lesson navigation' })
        await expect(nextCourseNav.getByRole('link')).toHaveCount(1)
        await expect(
          nextCourseNav.getByRole('link', { name: 'Write the headline' })
        ).toHaveAttribute('href', '/lessons/write-the-headline')
      }
    )

    test(
      'APP-PAGES-COLLECTION-029: collection.resume exposes the first record of the scope, in the collection’s order, for which the reader has no row, so each reader’s Resume leads to her own next lesson and none shows once she has finished the course',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember, signIn }) => {
        // GIVEN: Ada completed the first three lessons of "Data modelling",
        // Grace none, and Linus every one of them (and nothing of the other
        // course)
        await startServerWithSchema(courseLessonsSchema)
        await executeQuery(COURSE_LESSON_ROWS)
        const ada = await createAuthenticatedMember(LEARNER_ADA)
        await completeLessons(page.request, ada.user.id, [1, 2, 3])
        await createAuthenticatedMember(LEARNER_GRACE)
        const linus = await createAuthenticatedMember(LEARNER_LINUS)
        await completeLessons(page.request, linus.user.id, [1, 2, 3, 4])

        // WHEN: Ada opens a lesson of the course and presses Resume
        await signIn(LEARNER_ADA)
        await page.goto('/lessons/draw-the-model')
        await page.getByRole('link', { name: /^Resume/ }).click()

        // THEN: the fourth lesson, the first she has not completed, opens
        await expect(page).toHaveURL(/\/lessons\/name-your-tables$/)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Name your tables')

        // WHEN: Grace, who completed nothing, presses Resume on the same page
        await signIn(LEARNER_GRACE)
        await page.goto('/lessons/draw-the-model')

        // THEN: her Resume leads to the course's first lesson — Ada's
        // completions are not hers
        await expect(page.getByRole('link', { name: /^Resume/ })).toHaveAttribute(
          'href',
          '/lessons/collect-the-questions'
        )

        // WHEN: Linus, who completed the whole course, opens it
        await signIn(LEARNER_LINUS)
        await page.goto('/lessons/draw-the-model')

        // THEN: no Resume link is drawn, rather than one pointing into the
        // other course whose lessons he has not started
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Draw the model')
        await expect(page.getByRole('link', { name: /^Resume/ })).toHaveCount(0)
      }
    )

    test(
      'APP-PAGES-COLLECTION-030: a record the reader may not read is skipped by previous, next and resume within the scope, and its title never reaches the page',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: the second lesson of "Data modelling" is still a draft, which
        // the lessons' read rule hides from every reader, and Ada completed
        // the first lesson
        await startServerWithSchema(courseLessonsSchema)
        await executeQuery([
          ...COURSE_LESSON_ROWS,
          "UPDATE lessons SET status = 'draft' WHERE slug = 'draw-the-model'",
        ])
        const ada = await createAuthenticatedMember(LEARNER_ADA)
        await completeLessons(page.request, ada.user.id, [1])

        // WHEN: she opens the first lesson
        await page.goto('/lessons/collect-the-questions')

        // THEN: Next skips the draft and leads to the third lesson
        const nav = page.getByRole('navigation', { name: 'Lesson navigation' })
        await expect(nav.getByRole('link', { name: 'Pick field types' })).toHaveAttribute(
          'href',
          '/lessons/pick-field-types'
        )

        // AND: Resume skips it too, though she never completed it
        await expect(page.getByRole('link', { name: /^Resume/ })).toHaveAttribute(
          'href',
          '/lessons/pick-field-types'
        )

        // AND: the draft's title appears nowhere in the served page
        await expect(page.locator('body')).not.toContainText('Draw the model')

        // AND (control): from the third lesson, Previous also skips the draft
        await page.goto('/lessons/pick-field-types')
        await expect(
          page
            .getByRole('navigation', { name: 'Lesson navigation' })
            .getByRole('link', { name: 'Collect the questions' })
        ).toHaveAttribute('href', '/lessons/collect-the-questions')
      }
    )
  })

  // ════════════════════════════════════════════════════════════════════════
  // Sub-story 5 — Collection pages over row-level-permissioned tables
  // The `clients` table declares rowLevelPermissions.read. An ASSIGNED engineer
  // opens their own client's page (021). For a row the read rule hides from the visitor, the page
  // answers exactly as one addressed to a missing row — same 404, same body (DEC-256 point 83;
  // 022). An unknown id answers 404 (023).
  // ════════════════════════════════════════════════════════════════════════

  test.describe('Collection pages with row-level permissions', () => {
    const partnerAuth = {
      strategies: [{ type: 'emailAndPassword' as const }],
      // `admin` and `member` are built-in roles in Better Auth — declaring them
      // in `auth.roles[]` is rejected by the schema validator ("Custom role
      // names cannot conflict with built-in roles"). Only the custom role
      // (`engineer`) goes here; `admin` is always available as a built-in.
      roles: [{ name: 'engineer' }],
      scopeTables: ['clients'],
    }

    const partnerClientsTable = {
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const, required: true },
        { name: 'siret', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['engineer', 'admin'] as readonly string[],
        create: ['engineer', 'admin'] as readonly string[],
        update: ['engineer', 'admin'] as readonly string[],
        delete: ['engineer', 'admin'] as readonly string[],
      },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id' as const,
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    }

    const partnerSchema = {
      name: 'partner-app',
      auth: partnerAuth,
      tables: [partnerClientsTable],
      pages: [
        {
          id: '30',
          name: 'engineer-client-detail',
          path: '/engineer/clients/:id',
          access: ['engineer', 'admin'],
          collection: { table: 'clients', slugField: 'id' },
          meta: { title: '$record.name', description: 'Fiche client — $record.name' },
          components: [{ type: 'text', element: 'h1', content: '$record.name' }],
        },
      ],
    } as const

    test(
      'APP-PAGES-COLLECTION-021: assigned engineer sees the client detail page',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: engineer is assigned to client 'c1' via system.user_access
        await startServerWithSchema(partnerSchema as never)
        const { user } = await createAuthenticatedUser({
          email: 'engineer@example.com',
          password: 'SecurePass123!',
          name: 'Engineer',
        })
        await executeQuery([
          "INSERT INTO clients (id, name, siret) VALUES ('c1', 'Acme', '12345678900010'), ('c2', 'Globex', '98765432100020')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'engineer')`,
        ])

        // WHEN: engineer visits the assigned client detail page
        await page.goto('/engineer/clients/c1')

        // THEN: page renders with the substituted record title
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Acme')
      }
    )

    test(
      'APP-PAGES-COLLECTION-022: unassigned engineer gets the same 404 as an unknown id for a row the read rule hides',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: engineer assigned to c1; c2 exists but the read rule hides it
        // from them, and c3 does not exist at all
        await startServerWithSchema(partnerSchema as never)
        const { user } = await createAuthenticatedUser({
          email: 'engineer@example.com',
          password: 'SecurePass123!',
          name: 'Engineer',
        })
        await executeQuery([
          "INSERT INTO clients (id, name, siret) VALUES ('c1', 'Acme', '111'), ('c2', 'Globex', '222')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'engineer')`,
        ])

        // Positive control: the same visitor opens the row they ARE assigned
        // to, so a 404 below cannot come from a page that answers 404 to all.
        const assigned = await servedPage(page.request, '/engineer/clients/c1')
        expect(assigned.status).toBe(200)
        expect(assigned.body).toContain('Acme')

        // WHEN: the engineer requests the hidden row and a missing one
        const hidden = await servedPage(page.request, '/engineer/clients/c2')
        const missing = await servedPage(page.request, '/engineer/clients/c3')

        // THEN: the hidden row answers exactly as the missing one — the status
        // and the body are identical, so neither confirms that c2 exists, and
        // the hidden row's data never reaches the page
        expect(missing.status).toBe(404)
        expect(hidden.status).toBe(404)
        expect(hidden.body).toBe(missing.body)
        expect(hidden.body).not.toContain('Globex')
      }
    )

    test(
      'APP-PAGES-COLLECTION-023: unknown id still returns 404 (S1 anti-enumeration preserved)',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: engineer assigned to c1; visits a record id that does NOT exist
        await startServerWithSchema(partnerSchema as never)
        const { user } = await createAuthenticatedUser({
          email: 'engineer@example.com',
          password: 'SecurePass123!',
          name: 'Engineer',
        })
        await executeQuery([
          "INSERT INTO clients (id, name, siret) VALUES ('c1', 'Acme', '111')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'engineer')`,
        ])

        // WHEN: engineer requests a nonexistent id
        const response = await request.get('/engineer/clients/00000000000000000000000000000000')

        // THEN: 404 (anti-enumeration) — the same answer a row the read rule
        // hides gives (APP-PAGES-COLLECTION-022).
        expect(response.status()).toBe(404)
      }
    )
  })

  // ──────────────────────────────────────────────────────────────────────────
  // SQLite-engine parity probe (@spec)
  //
  // Every collection-pages @spec above boots the default Postgres engine, yet
  // SQLite is the zero-config default DB (no DATABASE_URL). The static-HTML page specs are
  // dialect-irrelevant by construction (no DB read), so we do NOT mass-wrap them — this single
  // probe targets the one dialect-sensitive page path: a collection page that READS DB-backed
  // records on the server and substitutes their field values ($record.*) into the SSR'd HTML. The
  // serialization hazard is that a `datetime` column and a `single-select` column round-trip
  // differently on SQLite (datetime is stored as TEXT, single-select as TEXT), and the collection
  // slug lookup + published-filter must execute against the SQLite dialect. A regression where the
  // SQLite branch fails to render the record (500 / blank body) or leaks a different serialized
  // form fails here. Coexists with the Postgres @spec/@regression coverage above (they cover the
  // identical scenarios on their own per-test Postgres server) — this probe is additive SQLite-only
  // parity, not a replacement.
  // ──────────────────────────────────────────────────────────────────────────
  test(
    'APP-PAGES-COLLECTION-SQLITE-001: collection page renders DB-backed record fields in SSR HTML under SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A zero-config SQLite app with a `posts` collection table and a
      // detail page that binds $record.title / $record.author / $record.body
      // and a published-status filter, mirroring the Postgres definition spec.
      await startServerWithSchema(
        {
          name: 'sqlite-collection-pages',
          tables: [definitionPostsTable],
          pages: [
            {
              id: '10',
              name: 'blog-post',
              path: '/blog/:slug',
              collection: {
                table: 'posts',
                slugField: 'slug',
                filter: [{ field: 'status', operator: 'eq', value: 'published' }],
              },
              meta: { title: '$record.title - SQLite Blog', description: '$record.excerpt' },
              components: [
                {
                  type: 'container',
                  element: 'article',
                  children: [
                    { type: 'text', element: 'h1', content: '$record.title' },
                    {
                      type: 'text',
                      element: 'p',
                      content: 'By $record.author',
                    },
                    { type: 'text', element: 'pre', content: '$record.body' },
                  ],
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      await test.step('seed a published post + a draft post on the SQLite engine', async () => {
        // WHEN: Two rows are inserted directly — one published (must render),
        // one draft (must be filtered out by the collection status filter).
        await executeQuery(
          `INSERT INTO "posts" (title, slug, body, excerpt, cover_image, status, published_at, author)
           VALUES
             ('SQLite Renders This', 'sqlite-renders-this', 'Body content here', 'An excerpt', 'https://example.com/c1.jpg', 'published', '2025-01-15T10:00:00Z', 'Alice'),
             ('SQLite Hides This Draft', 'sqlite-hidden-draft', 'Draft body', 'Draft excerpt', 'https://example.com/c2.jpg', 'draft', '2025-01-20T10:00:00Z', 'Bob')`
        )
      })

      await test.step('published record renders its DB field values into the SSR HTML', async () => {
        // WHEN: The published post slug is requested.
        await page.goto('/blog/sqlite-renders-this')

        // THEN: The SSR HTML carries the record's text fields read from SQLite —
        // title (h1), author (single-line-text), and rich-text body all resolve.
        await expect(page.locator('h1')).toHaveText('SQLite Renders This')
        await expect(page.locator('article p')).toContainText('Alice')
        await expect(page.locator('article pre')).toContainText('Body content here')

        // AND: the per-record meta.title resolves from the same SQLite read.
        const title = await page.title()
        expect(title).toContain('SQLite Renders This')
        expect(title).toContain('SQLite Blog')
      })

      await test.step('draft record is filtered out by the published-status filter under SQLite', async () => {
        // WHEN: The draft post slug is requested.
        const draftResponse = await page.goto('/blog/sqlite-hidden-draft')

        // THEN: The collection status filter (status = 'published') executes on
        // the SQLite dialect and excludes the draft → 404 (S1 anti-enumeration).
        expect(draftResponse?.status()).toBe(404)
      })
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // ZERO-CONFIG (`DATABASE_URL` UNSET) — the self-hosted default.
  //
  // It is also the LAST step of the workflow regression below, which gates CI:
  // `DATABASE_URL` unset is how every self-hosted binary boots, and a silent empty read there would
  // 404 every collection page on the default install without throwing or logging anything. The step
  // boots last, with its own data directory, so the Postgres-backed steps before it are untouched.
  //
  // WHY SQLITE-001 ABOVE DOES NOT COVER THIS: its `{ databaseEngine: 'sqlite' }`
  // option makes the fixture emit `DATABASE_URL=file:<path>` (fixtures/
  // server.ts:592-598), so the variable is SET despite its "zero-config SQLite"
  // wording. The discriminator here is `DATABASE_URL` being ABSENT, not the
  // engine being SQLite. This spec is the only one in the suite that spawns a
  // server with no `DATABASE_URL` at all — `rawDatabaseUrl: ''` is falsy in the
  // fixture's `databaseEnv` ternary, so the var is omitted from the child env
  // entirely, and `SOVRIUM_DATA_DIR` isolates the resulting
  // `./.sovrium/database.db` per test (exactly how a local app boots
  // the real preview).
  // ──────────────────────────────────────────────────────────────────────────
  test(
    'APP-PAGES-COLLECTION-SQLITE-002: collection page resolves its record when DATABASE_URL is unset (shipped zero-config default)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: An app booted the way every self-hosted binary boots by default —
      // no DATABASE_URL at all — with a `posts` collection page bound to `slug`.
      // No `collection.filter` is declared, so a 404 can only mean the slug
      // lookup itself failed to find the row (nothing else can reject it).
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const dataDir = join(
        tmpdir(),
        `sovrium_zeroconf_${String(Date.now())}_${Math.random().toString(36).slice(2)}`
      )

      await startServerWithSchema(
        {
          name: 'zero-config-collection',
          tables: [definitionPostsTable],
          pages: [
            {
              id: '10',
              name: 'blog-post',
              path: '/blog/:slug',
              collection: { table: 'posts', slugField: 'slug' },
              meta: { title: '$record.title - Zero Config Blog' },
              components: [
                {
                  type: 'container',
                  element: 'article',
                  children: [
                    { type: 'text', element: 'h1', content: '$record.title' },
                    { type: 'text', element: 'p', content: 'By $record.author' },
                  ],
                },
              ],
            },
          ],
        },
        { rawDatabaseUrl: '', env: { SOVRIUM_DATA_DIR: dataDir } }
      )

      // WHEN: A record is created through the records API, which reaches the
      // database by a DIFFERENT path than the page renderer's
      // DataSourceRepository.
      const createResponse = await request.post('/api/tables/posts/records', {
        data: {
          title: 'Zero Config Post',
          slug: 'zero-config-post',
          body: 'Body stored on the zero-config SQLite database',
          author: 'Alice',
          status: 'published',
        },
      })

      // THEN (positive control): the write path works on the zero-config engine.
      // This is what makes the assertion below unambiguous — if the page 404s
      // while these pass, the database, the table, the row and the slug value
      // are all provably fine, so only the DataSourceRepository read can be at
      // fault. Without this control a 404 could equally mean "boot failed" or
      // "row never landed".
      expect(createResponse.status()).toBe(201)

      const readResponse = await request.get('/api/tables/posts/records')
      expect(readResponse.status()).toBe(200)
      const listed = (await readResponse.json()) as {
        records: { fields: { slug: string; author: string } }[]
      }
      expect(listed.records.map((r) => r.fields.slug)).toContain('zero-config-post')
      expect(listed.records[0]?.fields.author).toBe('Alice')

      // THEN: the collection page resolves that same row and substitutes its
      // fields into the SSR'd HTML.
      const pageResponse = await page.goto('/blog/zero-config-post')
      expect(pageResponse?.status()).toBe(200)
      await expect(page.locator('h1')).toHaveText('Zero Config Post')
      await expect(page.locator('article p')).toContainText('Alice')
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // REGRESSION (hand-written; multi-server)
  //
  // Steps that only read share a boot. The definition sub-story keeps its own
  // config (its `posts` table carries an `archived` status the others lack);
  // the listing, SEO and previous/next sub-stories share
  // `blogRegressionSchema` and empty the table between them. A step reboots
  // only for a different app, a different engine or a different database
  // posture.
  //
  // Precedent: the regression of authentication/email-password-auth.
  // ──────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COLLECTION-PAGES-REGRESSION: full collection-pages workflow (definition + listing + SEO + prev/next)',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      // Reset helper — drops the `public` schema so the engine can recreate
      // tables with different column shapes between sub-stories.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Sub-story 1: Collection Page Definition
      // ------------------------------------------------------------------

      await test.step('Setup: definition schema + seeded posts', async () => {
        await resetPublicSchema()
        await startServerWithSchema(definitionSchema)
        await seedDefinitionPosts(executeQuery)
      })

      await test.step('APP-PAGES-COLLECTION-001: collection.table valid (schema loaded)', async () => {
        const res = await request.get('/blog/my-first-post')
        expect(res.status()).toBe(200)
      })

      await test.step('APP-PAGES-COLLECTION-002: slugField maps to URL parameter', async () => {
        await page.goto('/blog/my-first-post')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('My First Post')
      })

      await test.step('APP-PAGES-COLLECTION-003: dynamic :slug segment resolves', async () => {
        const res = await request.get('/blog/test-post')
        expect(res.status()).toBe(200)
      })

      await test.step('APP-PAGES-COLLECTION-004: N routes from one page config', async () => {
        const res1 = await request.get('/blog/my-first-post')
        const res2 = await request.get('/blog/second-post')
        expect(res1.status()).toBe(200)
        expect(res2.status()).toBe(200)
        expect(await res1.text()).toContain('My First Post')
        expect(await res2.text()).toContain('Second Post')
      })

      await test.step('APP-PAGES-COLLECTION-005: $record.* resolves in components + meta', async () => {
        await page.goto('/blog/test-post')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Test Post')
        await expect(page.locator('article p')).toContainText('By Carol')
        await expect(page).toHaveTitle('Test Post - My Blog')
      })

      await test.step('APP-PAGES-COLLECTION-006: non-existent slug → 404', async () => {
        const res = await request.get('/blog/nonexistent-slug-xyz')
        expect(res.status()).toBe(404)
      })

      await test.step('APP-PAGES-COLLECTION-007: filter excludes draft → 404', async () => {
        const res = await request.get('/blog/draft-post-slug')
        expect(res.status()).toBe(404)
      })

      // Last of this boot: it soft-deletes `second-post`, which no step above
      // reads after this point.
      await test.step('APP-PAGES-COLLECTION-024: a soft-deleted post answers 404', async () => {
        await expectSoftDeletedPostAnswers404(request, executeQuery)
      })

      // ------------------------------------------------------------------
      // Sub-story 2: Collection Listing
      // ------------------------------------------------------------------

      await test.step('Setup: the regression blog + the listing posts (reset)', async () => {
        await resetPublicSchema()
        await startServerWithSchema(blogRegressionSchema)
        await seedListingPosts(executeQuery)
      })

      await test.step('APP-PAGES-COLLECTION-008: published records displayed', async () => {
        await page.goto('/blog')
        await expect(page.getByRole('heading', { level: 1, name: 'Blog' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Newest Published Post' })).toBeVisible()
      })

      await test.step('APP-PAGES-COLLECTION-009: detail-page links use $record.slug', async () => {
        const link = page.getByRole('link', { name: 'Newest Published Post' })
        await expect(link).toHaveAttribute('href', '/blog/newest-published')
      })

      await test.step('APP-PAGES-COLLECTION-010: numbered pagination controls visible', async () => {
        const pagination = page.getByRole('navigation', { name: 'pagination' })
        await expect(pagination).toBeVisible()
        await expect(pagination.getByRole('link', { name: '1', exact: true })).toBeVisible()
        await expect(pagination.getByRole('link', { name: '2', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-COLLECTION-011: filter hides draft posts', async () => {
        await expect(page.getByText('Draft Post That Should Not Appear')).toBeHidden()
      })

      await test.step('APP-PAGES-COLLECTION-012: sort published_at desc', async () => {
        await expect(page.locator('#posts-list h2 a').first()).toHaveText('Newest Published Post')
      })

      // ------------------------------------------------------------------
      // Sub-story 3: Dynamic SEO for Collections
      // ------------------------------------------------------------------

      await test.step('Setup: the SEO post replaces the listing posts (same boot)', async () => {
        await executeQuery(`DELETE FROM "posts"`)
        await seedSeoPosts(executeQuery)
      })

      await test.step('APP-PAGES-COLLECTION-013: meta.title resolves $record.title', async () => {
        await page.goto('/blog/test-post')
        const title = await page.title()
        expect(title).toContain('Test Post')
        expect(title).toContain('My Blog')
      })

      await test.step('APP-PAGES-COLLECTION-014: meta.description resolves $record.excerpt', async () => {
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          /short summary/
        )
      })

      await test.step('APP-PAGES-COLLECTION-015: og:image resolves $record.cover_image', async () => {
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          'https://example.com/cover-test.jpg'
        )
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Test Post'
        )
      })

      await test.step('APP-PAGES-COLLECTION-016: JSON-LD Article with nested Person author', async () => {
        const ldScript = await page.locator('script[type="application/ld+json"]').textContent()
        expect(ldScript ?? '').toMatch(/"@type"\s*:\s*"Article"/)
        expect(ldScript ?? '').toMatch(/"headline"\s*:\s*"Test Post"/)
        expect(ldScript ?? '').toMatch(/"@type"\s*:\s*"Person"/)
        expect(ldScript ?? '').toMatch(/"name"\s*:\s*"Carol"/)
      })

      await test.step('APP-PAGES-COLLECTION-017: canonical URL per record', async () => {
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://myblog.example/blog/test-post'
        )
      })

      await test.step('APP-PAGES-COLLECTION-043: a record value fills the page title but is never written into a script or a style the page meta declares', async () => {
        await executeQuery(
          `INSERT INTO "posts" (title, slug, excerpt, status)
           VALUES ('${SCRIPT_BREAKING_TITLE.replaceAll("'", "''")}', 'quoted-post',
                   'A post whose title carries a quote.', 'published')`
        )
        await page.goto('/blog/quoted-post')
        await expect(page).toHaveTitle(`${SCRIPT_BREAKING_TITLE} - My Blog`)
        const globals = await page.evaluate(() => {
          const w = window as unknown as Record<string, unknown>
          return { postTitle: w['__postTitle'], pwned: w['__pwned'] }
        })
        expect(globals).toEqual({ postTitle: '$record.title', pwned: undefined })
        const styles = await page
          .locator('head style')
          .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
        expect(styles.filter((css) => css.includes('.post-banner'))).toEqual([
          '.post-banner { color: rgb(1, 2, 3) } /* $record.title */',
        ])
      })

      // ------------------------------------------------------------------
      // Sub-story 4: Collection Pagination (Prev/Next)
      // ------------------------------------------------------------------

      await test.step('Setup: the previous/next posts replace the SEO posts (same boot)', async () => {
        await executeQuery(`DELETE FROM "posts"`)
        await seedPrevNextPosts(executeQuery)
      })

      await test.step('APP-PAGES-COLLECTION-018: previous link on middle post', async () => {
        await page.goto('/blog/second-post')
        const prevLink = page.locator('nav a[href="/blog/first-post"]')
        await expect(prevLink).toBeVisible()
        await expect(prevLink).toHaveText('First Post')
      })

      await test.step('APP-PAGES-COLLECTION-019: next link on middle post', async () => {
        await page.goto('/blog/second-post')
        const nextLink = page.locator('nav a[href="/blog/third-post"]')
        await expect(nextLink).toBeVisible()
        await expect(nextLink).toHaveText('Third Post')
      })

      await test.step('APP-PAGES-COLLECTION-020: first record drops previous link', async () => {
        await page.goto('/blog/first-post')
        const navLinks = page.locator('nav a')
        await expect(navLinks).toHaveCount(1)
        await expect(navLinks.first()).toHaveAttribute('href', '/blog/second-post')
      })

      // ------------------------------------------------------------------
      // Sub-story 5: Collection pages with row-level read perms (hidden row = missing row)
      // ------------------------------------------------------------------

      const partnerRegressionSchema = {
        name: 'partner-regression-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          // `admin` is built-in — only declare custom roles.
          roles: [{ name: 'engineer' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            primaryKey: { type: 'text' as const, field: 'id' as const },
            fields: [
              { name: 'name', type: 'single-line-text' as const, required: true },
              { name: 'siret', type: 'single-line-text' as const },
            ],
            permissions: {
              read: ['engineer', 'admin'] as readonly string[],
              create: ['engineer', 'admin'] as readonly string[],
              update: ['engineer', 'admin'] as readonly string[],
              delete: ['engineer', 'admin'] as readonly string[],
            },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'id' as const,
                  operator: 'in' as const,
                  value: '$currentUser.assignments.clients',
                },
              },
            },
          },
        ],
        pages: [
          {
            id: '30',
            name: 'engineer-client-detail',
            path: '/engineer/clients/:id',
            access: ['engineer', 'admin'],
            collection: { table: 'clients', slugField: 'id' },
            meta: { title: '$record.name', description: 'Fiche client — $record.name' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
            ],
          },
        ],
      } as const

      let regressionEngineerId: string

      await test.step('Setup: partner schema + engineer user with user_access assignment to c1', async () => {
        await resetPublicSchema()
        await startServerWithSchema(partnerRegressionSchema as never)
        // Sign up and capture the engineer id; the user is `member` in Better
        // Auth but holds `role: 'engineer'` in user_access so the page guard
        // overlay grants access.
        const signupRes = await request.post('/api/auth/sign-up/email', {
          data: {
            email: 'regression-engineer@example.com',
            password: 'SecurePass123!',
            name: 'Regression Engineer',
          },
        })
        const signupBody = (await signupRes.json()) as { user: { id: string } }
        regressionEngineerId = signupBody.user.id
        await executeQuery([
          "INSERT INTO clients (id, name, siret) VALUES ('c1', 'Acme', '111'), ('c2', 'Globex', '222')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${regressionEngineerId}', 'clients', ARRAY['c1'], 'engineer')`,
        ])
      })

      await test.step('APP-PAGES-COLLECTION-021: assigned engineer sees the client detail page', async () => {
        await page.goto('/engineer/clients/c1')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Acme')
      })

      await test.step('APP-PAGES-COLLECTION-022: unassigned engineer gets the same 404 as an unknown id for a row the read rule hides', async () => {
        const hidden = await servedPage(page.request, '/engineer/clients/c2')
        const missing = await servedPage(page.request, '/engineer/clients/c3')
        expect(missing.status).toBe(404)
        expect(hidden.status).toBe(404)
        expect(hidden.body).toBe(missing.body)
        expect(hidden.body).not.toContain('Globex')
      })

      await test.step('APP-PAGES-COLLECTION-023: nonexistent id still returns 404 (S1 anti-enumeration preserved)', async () => {
        const response = await page.request.get(
          '/engineer/clients/00000000000000000000000000000000'
        )
        expect(response.status()).toBe(404)
      })

      // LAST: the SQLite lane. A re-boot is how this rollup changes table shape between
      // sub-stories, and running this one last leaves every Postgres step above untouched.
      await test.step('APP-PAGES-COLLECTION-SQLITE-001: collection page renders DB-backed record fields in SSR HTML under SQLite', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-collection-pages',
            tables: [definitionPostsTable],
            pages: [
              {
                id: '10',
                name: 'blog-post',
                path: '/blog/:slug',
                collection: {
                  table: 'posts',
                  slugField: 'slug',
                  filter: [{ field: 'status', operator: 'eq', value: 'published' }],
                },
                meta: { title: '$record.title - SQLite Blog', description: '$record.excerpt' },
                components: [
                  {
                    type: 'container',
                    element: 'article',
                    children: [
                      { type: 'text', element: 'h1', content: '$record.title' },
                      { type: 'text', element: 'p', content: 'By $record.author' },
                      { type: 'text', element: 'pre', content: '$record.body' },
                    ],
                  },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await executeQuery(
          `INSERT INTO "posts" (title, slug, body, excerpt, cover_image, status, published_at, author)
           VALUES
             ('SQLite Renders This', 'sqlite-renders-this', 'Body content here', 'An excerpt', 'https://example.com/c1.jpg', 'published', '2025-01-15T10:00:00Z', 'Alice'),
             ('SQLite Hides This Draft', 'sqlite-hidden-draft', 'Draft body', 'Draft excerpt', 'https://example.com/c2.jpg', 'draft', '2025-01-20T10:00:00Z', 'Bob')`
        )

        // The published record's DB field values reach the SSR HTML…
        await page.goto('/blog/sqlite-renders-this')
        await expect(page.locator('h1')).toHaveText('SQLite Renders This')
        await expect(page.locator('article p')).toContainText('Alice')
        await expect(page.locator('article pre')).toContainText('Body content here')
        // …including the per-record meta.title, resolved from the same read.
        const title = await page.title()
        expect(title).toContain('SQLite Renders This')
        expect(title).toContain('SQLite Blog')

        // AND: the status filter executes on the SQLite dialect, so the draft
        // is excluded — 404, not a rendered draft (S1 anti-enumeration).
        expect((await page.goto('/blog/sqlite-hidden-draft'))?.status()).toBe(404)
      })

      {
        // Both engines: the collection filter compiles the empty rule into each
        // dialect's own SQL, and the `@spec` above boots PostgreSQL only. The
        // engines are looped inside the step rather than through `eachDialect`,
        // which would add a file to the SQLite coverage doc.
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-3: a help centre publishes the articles with no pending edits — APP-PAGES-COLLECTION-025: {} and [] are empty, {"title": null} and [null] are not', async () => {
          for (const dialect of ['postgres', 'sqlite'] as const) {
            await startServerWithSchema(helpCentreSchema, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await seedHelpArticles(executeQuery)
            await expectHelpCentreReadsTheOneEmptyRule(request, dialect)
          }
        })
      }

      {
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-4: an invoice page names its client from the invoice and its issuer from the company', async () => {
          await startServerWithSchema(ownRecordSchema, { freshDatabase: true })
          await seedCompanyAndInvoice(executeQuery)
        })

        await test.step('APP-PAGES-COLLECTION-026: a bound node prints its own record, on a collection page and on a page-level dataSource page', async () => {
          await expectEachNodeReadsItsOwnRecord(page, '/invoices/INV-2025-031')
          await expectEachNodeReadsItsOwnRecord(page, '/bills/INV-2025-031')
        })
      }

      {
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-5: a bilingual blog translates its byline and tab title', async () => {
          await startServerWithSchema(translatedBylineSchema, { freshDatabase: true })
          await seedDefinitionPosts(executeQuery)
        })

        await test.step('APP-PAGES-COLLECTION-027: a $t: translation carrying $record.* is filled from the page record in every language', async () => {
          await page.goto('/blog/my-first-post')
          await expect(page.getByTestId('byline')).toHaveText('Written by Alice')
          await expect(page).toHaveTitle('My First Post — the blog')
          await page.goto('/blog/second-post')
          await expect(page.getByTestId('byline')).toHaveText('Written by Bob')
          await page
            .context()
            .addCookies([
              { name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin },
            ])
          await page.goto('/blog/my-first-post')
          await expect(page.getByTestId('byline')).toHaveText('Écrit par Alice')
          await expect(page).toHaveTitle('My First Post — le blog')
          await page.context().clearCookies({ name: 'sovrium_language' })
        })
      }

      {
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-6: a course keeps its lessons in order and resumes each reader where she stopped', async () => {
          await startServerWithSchema(courseLessonsSchema, { freshDatabase: true })
          await executeQuery([
            ...COURSE_LESSON_ROWS,
            "UPDATE lessons SET status = 'draft' WHERE slug = 'pick-field-types'",
          ])
          const ada = await createAuthenticatedMember(LEARNER_ADA)
          await completeLessons(page.request, ada.user.id, [1])
        })

        await test.step('APP-PAGES-COLLECTION-028: previous and next stay inside the lesson’s course', async () => {
          await page.goto('/lessons/name-your-tables')
          const nav = page.getByRole('navigation', { name: 'Lesson navigation' })
          await expect(nav.getByRole('link')).toHaveCount(1)
          await expect(nav.getByRole('link', { name: 'Plan the homepage' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-COLLECTION-029: resume leads the reader to her first lesson with no completion', async () => {
          await signIn(LEARNER_ADA)
          await page.goto('/lessons/collect-the-questions')
          await expect(page.getByRole('link', { name: /^Resume/ })).toHaveAttribute(
            'href',
            '/lessons/draw-the-model'
          )
        })

        await test.step('APP-PAGES-COLLECTION-030: a lesson she may not read is skipped and never named', async () => {
          await page.goto('/lessons/draw-the-model')
          const nav = page.getByRole('navigation', { name: 'Lesson navigation' })
          await expect(nav.getByRole('link', { name: 'Name your tables' })).toHaveAttribute(
            'href',
            '/lessons/name-your-tables'
          )
          await expect(page.locator('body')).not.toContainText('Pick field types')
        })
      }

      {
        await test.step('APP-PAGES-COLLECTION-044: a neighbouring record’s values are shown as text, whether the template naming $collection.previous or $collection.next is text or markup', async () => {
          await startServerWithSchema(readingListSchema, { freshDatabase: true })
          await seedReadingList(executeQuery)
          await page.goto('/reading/the-middle')

          const asText = page.getByTestId('next-as-text')
          await expect(asText).toHaveText(NEIGHBOUR_TITLE_WITH_MARKUP)
          await expect(asText.locator('img')).toHaveCount(0)

          const inMarkup = page.getByTestId('next-in-markup')
          await expect(inMarkup.locator('strong')).toHaveText(NEIGHBOUR_TITLE_WITH_MARKUP)
          await expect(inMarkup.locator('img')).toHaveCount(0)

          const previous = page.getByTestId('previous-in-markup')
          await expect(previous.locator('em')).toHaveText(
            '<b onmouseover="window.__neighbourMarkup=2">Prologue</b>'
          )
          await expect(previous.locator('b')).toHaveCount(0)

          await previous.hover()
          expect(
            await page.evaluate(() => (window as { __neighbourMarkup?: number }).__neighbourMarkup)
          ).toBeUndefined()
        })
      }

      {
        // Both engines, the PostgreSQL boot west of UTC, looped inside the step
        // as REGRESSION-3 loops them.
        await test.step('APP-PAGES-COLLECTION-031: a MIN or MAX rollup over a date field prints the same calendar day on a record page on PostgreSQL and on SQLite, as the records API reads it, whatever the server time zone', async () => {
          await expectVisitDaysOnEachEngine({ startServerWithSchema, page, request, executeQuery })
        })
      }

      {
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-7: an architecture studio publishes each case study with a French and an English slug', async () => {
          await startServerWithSchema(caseStudiesApp(), {
            freshDatabase: true,
            env: { BASE_URL: STUDIO_ORIGIN },
          })
          await seedCaseStudies(executeQuery)
        })

        await test.step('APP-PAGES-COLLECTION-032: each language’s address finds its record by that language’s field', async () => {
          expect((await page.goto('/fr/cas/renovation-ecole-lyon'))?.status()).toBe(200)
          await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
          expect((await page.goto('/en/cases/lyon-school-retrofit'))?.status()).toBe(200)
          await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
          for (const path of ['/fr/cas/lyon-school-retrofit', '/en/cases/renovation-ecole-lyon']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
          }
        })

        await test.step('APP-PAGES-COLLECTION-033: both addresses of a record are its hreflang alternates, and the switcher leads to the twin', async () => {
          for (const path of ['/en/cases/lyon-school-retrofit', '/fr/cas/renovation-ecole-lyon']) {
            await page.goto(path)
            expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(lyonSchoolPairing)
          }
          await page.goto('/en/cases/lyon-school-retrofit')
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-fr-FR"]').click()
          await expect(page).toHaveURL(/\/fr\/cas\/renovation-ecole-lyon$/)
        })

        await test.step('APP-PAGES-COLLECTION-034: the sitemap pairs each record’s two addresses', async () => {
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          for (const loc of Object.values(lyonSchoolPairing)) {
            expect(sitemapAlternates(sitemap, loc), `sitemap pairs of ${loc}`).toEqual(
              lyonSchoolPairing
            )
          }
          expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/renovation-ecole-lyon<`)
        })

        await test.step('APP-PAGES-COLLECTION-035: a record with no slug in a language has no page, alternate or sitemap entry there', async () => {
          expect((await page.goto('/fr/cas/chai-bordelais'))?.status()).toBe(200)
          expect(Object.values(await htmlAlternates(page))).toContain(
            `${STUDIO_ORIGIN}/fr/cas/chai-bordelais`
          )
          for (const href of Object.values(await htmlAlternates(page))) {
            expect(href).toBe(`${STUDIO_ORIGIN}/fr/cas/chai-bordelais`)
          }
          for (const path of ['/en/cases/chai-bordelais', '/fr/cas/bristol-harbour-office']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
          }
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/en/cases/bristol-harbour-office</loc>`)
          expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/<`)
          expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/<`)
        })
      }

      {
        // One translatable slug field instead of one field per language: the
        // same studio, the same pairing, one boot for 039–041.
        await test.step('APP-PAGES-COLLECTION-039: one translatable slug field finds each language’s record by that language’s value', async () => {
          await bootTranslatableStudio(startServerWithSchema, executeQuery, {
            freshDatabase: true,
          })
          await expectTranslatableSlugResolves(page)
        })

        await test.step('APP-PAGES-COLLECTION-040: alternates, switcher and sitemap pair a translatable slug’s addresses as the map form does', async () => {
          await expectTranslatableSlugPairs(page)
        })

        await test.step('APP-PAGES-COLLECTION-041: a translatable slug with no value in a language has no page, alternate or sitemap entry there, whatever the read fallback gives', async () => {
          expect((await page.goto('/en/cases/bristol-harbour-office'))?.status()).toBe(200)
          for (const href of Object.values(await htmlAlternates(page))) {
            expect(href).toBe(`${STUDIO_ORIGIN}/en/cases/bristol-harbour-office`)
          }
          for (const path of ['/fr/cas/bristol-harbour-office', '/en/cases/chai-bordelais']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
          }
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/fr/cas/chai-bordelais</loc>`)
          expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/bristol-harbour-office`)
        })

        // SQLite stores a translatable slug as JSON text and reads one language
        // through `json_extract`, a road of its own: the same studio, one boot.
        await test.step('APP-PAGES-COLLECTION-PAGES-REGRESSION-8: the studio on SQLite reads its translatable slug from JSON text — APP-PAGES-COLLECTION-039 and -040: each address finds its record and pairs it as on PostgreSQL', async () => {
          await bootTranslatableStudio(startServerWithSchema, executeQuery, {
            freshDatabase: true,
            databaseEngine: 'sqlite',
          })
          await expectTranslatableSlugResolves(page)
          await expectTranslatableSlugPairs(page)
        })
      }

      await test.step('APP-PAGES-COLLECTION-036: sovrium validate refuses an undeclared language, a missing field or a non-text field in a slug field map', async () => {
        const undeclared = await validateConfig(
          caseStudiesAppWith({ slugField: { fr: 'slug_fr', en: 'slug_en', de: 'slug_de' } })
        )
        expect(undeclared.exitCode).toBe(1)
        expect(undeclared.stderr).toContain('language "de" (slug_de)')
        const notText = await validateConfig(
          caseStudiesAppWith({
            path: { fr: '/cas/:slug_fr', en: '/cases/:reference' },
            slugField: { fr: 'slug_fr', en: 'reference' },
          })
        )
        expect(notText.exitCode).toBe(1)
        expect(notText.stderr).toContain('single-line-text')
      })

      await test.step('APP-PAGES-COLLECTION-037: sovrium validate refuses a slug field map beside a plain path or a path lacking its segment', async () => {
        const plainPath = await validateConfig(caseStudiesAppWith({ path: '/cases/:slug_en' }))
        expect(plainPath.exitCode).toBe(1)
        expect(plainPath.stderr).toContain('path per language')
        const wrongSegment = await validateConfig(
          caseStudiesAppWith({ path: { fr: '/cas/:slug', en: '/cases/:slug_en' } })
        )
        expect(wrongSegment.exitCode).toBe(1)
        expect(wrongSegment.stderr).toContain(':slug_fr')
      })

      await test.step('APP-PAGES-COLLECTION-038: sovrium validate warns once about a slug field that is not unique', async () => {
        const outcome = await validateConfig(
          caseStudiesAppWith({
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'slug_fr', type: 'single-line-text' },
              { id: 3, name: 'slug_en', type: 'single-line-text' },
              { id: 4, name: 'reference', type: 'integer' },
            ],
            unique: [{ fields: ['slug_fr'] }],
          })
        )
        expect(outcome.exitCode).toBe(0)
        const warnings = outcome.stderr.split('\n').filter((line) => line.startsWith('Warning:'))
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('slug_en')
      })

      await test.step('APP-PAGES-COLLECTION-042: sovrium validate refuses a slug field map naming a translatable field and warns once about one that is not unique', async () => {
        const mixed = await validateConfig(
          translatableSlugApp({ unique: false }, { fr: 'slug', en: 'slug' })
        )
        expect(mixed.exitCode).toBe(1)
        expect(mixed.stderr).toMatch(/translatable/)
        const named = await validateConfig(translatableSlugApp({ unique: true }))
        expect(named.exitCode, named.stderr).toBe(0)
        expect(named.stderr.split('\n').filter((line) => line.startsWith('Warning:'))).toEqual([])
        const loose = await validateConfig(translatableSlugApp({ unique: false }))
        expect(loose.exitCode, loose.stderr).toBe(0)
        const warnings = loose.stderr.split('\n').filter((line) => line.startsWith('Warning:'))
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('unique')
      })

      // Last: it boots with no DATABASE_URL and its own data directory, so it
      // needs no fresh database and leaves none behind for a later story.
      await test.step('APP-PAGES-COLLECTION-SQLITE-002: collection page resolves its record when DATABASE_URL is unset (shipped zero-config default)', async () => {
        await walkZeroConfigCollection({ startServerWithSchema, page, request })
      })
    }
  )

  test(
    'APP-PAGES-COLLECTION-025: a collection isEmpty filter counts an empty JSON object or list as empty, and an object or list holding anything as a value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a help centre that publishes an article only while its
      // `pending_edits` JSON is empty, and five articles, one per boundary
      await startServerWithSchema(helpCentreSchema)
      await seedHelpArticles(executeQuery)
      // WHEN: each article's address is requested
      // THEN: the three with an empty object, an empty list or NULL render; the
      // two whose JSON holds a null key or a null entry answer 404
      await expectHelpCentreReadsTheOneEmptyRule(request)
    }
  )
})

// ════════════════════════════════════════════════════════════════════════════
// A bound node is filled by its OWN record (DEC-440)
//
// A page bound to one record distributes it into its tree before any nested
// binding resolves. It skips a node that declares its own `dataSource`, its text and props as well
// as its children: filled from the page, a `$record.name` there would print the PAGE record's
// `name`. The issuer block below is bound to the one-row `company` table on an invoice page; both
// tables have a `name`, which is what makes the wrong record visible rather than merely blank.
// ════════════════════════════════════════════════════════════════════════════

/** The invoice page's two arms: a `collection` page and a page-level `dataSource`. */
const issuerBlock = {
  type: 'container' as const,
  props: { id: 'issuer', title: 'Issued by $record.name' },
  dataSource: { table: 'company', mode: 'single' as const },
  content: 'Issued by $record.name, trading since $record.founded_on',
}

/** An unbound sibling: the page's own record, the control. */
const subjectLine = {
  type: 'text' as const,
  element: 'p' as const,
  props: { id: 'subject' },
  content: 'Invoice for $record.name',
}

const ownRecordSchema = {
  name: 'bound-node-own-record-app',
  tables: [
    {
      name: 'company',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'founded_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'invoices',
      fields: [
        { name: 'number', type: 'single-line-text' as const },
        { name: 'name', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'invoice',
      path: '/invoices/:number',
      meta: { lang: 'en-US', title: 'Invoice', description: 'One invoice' },
      collection: { table: 'invoices', slugField: 'number' },
      components: [subjectLine, issuerBlock],
    },
    {
      name: 'bill',
      path: '/bills/:number',
      meta: { lang: 'en-US', title: 'Bill', description: 'One bill' },
      dataSource: { table: 'invoices', mode: 'single' as const, param: 'number' },
      components: [subjectLine, issuerBlock],
    },
  ],
} as const

const seedCompanyAndInvoice = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([
    "INSERT INTO company (name, founded_on) VALUES ('Atelier Lumière', '2011-03-03')",
    "INSERT INTO invoices (number, name) VALUES ('INV-2025-031', 'Website redesign')",
  ])
}

/** What the invoice page must print on either arm. */
const expectEachNodeReadsItsOwnRecord = async (page: Page, path: string) => {
  await page.goto(path)

  // The unbound line reads the page's invoice
  await expect(page.locator('#subject')).toHaveText('Invoice for Website redesign')

  // The bound block reads the company — its text, its attribute, and its date
  // formatted by the COMPANY table's type
  const issuer = page.locator('#issuer')
  await expect(issuer).toContainText('Issued by Atelier Lumière, trading since Mar 3, 2011')
  await expect(issuer).toHaveAttribute('title', 'Issued by Atelier Lumière')

  // Never the invoice's name, and never an empty date
  await expect(issuer).not.toContainText('Website redesign')
  await expect(issuer).not.toContainText('trading since ,')
}

test.describe('US-PAGES-COLLECTION-PAGES: a bound node reads its own record', () => {
  test(
    'APP-PAGES-COLLECTION-026: on a page bound to one record, a component with its own dataSource prints its own record in its text and props, while an unbound sibling prints the page record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice page whose issuer block is bound to the company table,
      // reached as a collection page and as a page-level dataSource page
      await startServerWithSchema(ownRecordSchema)
      await seedCompanyAndInvoice(executeQuery)

      // WHEN: the invoice is read through the collection page
      // THEN: the issuer block names the company, the subject line the invoice
      await expectEachNodeReadsItsOwnRecord(page, '/invoices/INV-2025-031')

      // WHEN: the same invoice is read through the page-level dataSource page
      // THEN: the same split holds
      await expectEachNodeReadsItsOwnRecord(page, '/bills/INV-2025-031')
    }
  )
})

// ════════════════════════════════════════════════════════════════════════════
// APP-PAGES-COLLECTION-027 — a record reference inside a translation
//
// A bilingual blog writes its byline and its tab title as `$t:` keys, because
// word order changes between languages: « Written by Alice » is « Écrit par
// Alice ». The reference therefore lives INSIDE the translation value, and the
// page has to fill it there — after the key is translated, from the page's own
// record — or the reader meets `$record.author` in prose.
// ════════════════════════════════════════════════════════════════════════════

const translatedBylineSchema = {
  name: 'bilingual-blog',
  tables: [definitionPostsTable],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'post.byline': 'Written by $record.author',
        'post.tabTitle': '$record.title — the blog',
      },
      fr: {
        'post.byline': 'Écrit par $record.author',
        'post.tabTitle': '$record.title — le blog',
      },
    },
  },
  pages: [
    {
      id: '40',
      name: 'blog-post',
      path: '/blog/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      meta: { title: '$t:post.tabTitle', description: '$record.excerpt' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'text',
          element: 'p',
          props: { 'data-testid': 'byline' },
          content: '$t:post.byline',
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-COLLECTION-PAGES: a record reference inside a translation', () => {
  test(
    'APP-PAGES-COLLECTION-027: a $t: key whose translation carries $record.* is filled from the page’s record in every language, in the body and in the tab title, with no reference left in the served page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual blog, and Alice's published post
      await startServerWithSchema(translatedBylineSchema)
      await seedDefinitionPosts(executeQuery)

      // WHEN: an English reader opens Alice's post
      await page.goto('/blog/my-first-post')

      // THEN: the translated byline names the post's author
      await expect(page.getByRole('heading', { level: 1, name: 'My First Post' })).toBeVisible()
      await expect(page.getByTestId('byline')).toHaveText('Written by Alice')

      // AND: so does the translated tab title, from the same record
      await expect(page).toHaveTitle('My First Post — the blog')

      // AND: Bob's post names Bob — the reference follows the record, not the first one read
      await page.goto('/blog/second-post')
      await expect(page.getByTestId('byline')).toHaveText('Written by Bob')

      // AND: no reference reaches the served bytes
      const served = await (await page.request.get('/blog/my-first-post')).text()
      expect(served).not.toContain('$record.')
      expect(served).toContain('Written by Alice')

      // WHEN: the reader switches to French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/blog/my-first-post')

      // THEN: the French translation is filled from the same record
      await expect(page.getByTestId('byline')).toHaveText('Écrit par Alice')
      await expect(page).toHaveTitle('My First Post — le blog')
    }
  )
})

// ════════════════════════════════════════════════════════════════════════
// A day stays a day on a record page, whatever the engine
//
// PostgreSQL hands a `date` value back as a `Date` at UTC midnight; SQLite
// hands back its text. The records API reads both as the day (`2026-01-15`),
// and so does a `date` field printed on a page. A MIN or MAX rollup over a `date` field prints the
// day too, never the raw instant (`2026-01-15T00:00:00.000Z`). The server's own time zone must not
// move the day either, so the PostgreSQL boot runs west of UTC.
// ════════════════════════════════════════════════════════════════════════

/** A clinic's patients, each with visits; the first visit is a MIN rollup over a date. */
const patientVisitsSchema = {
  name: 'clinic-visits',
  tables: [
    {
      id: 1,
      name: 'patients',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'visits',
          type: 'relationship' as const,
          relatedTable: 'visits',
          relationType: 'one-to-many' as const,
          foreignKey: 'patient_id',
        },
        {
          id: 4,
          name: 'first_visit',
          type: 'rollup' as const,
          relationshipField: 'visits',
          relatedField: 'visited_on',
          aggregation: 'min' as const,
        },
        {
          id: 5,
          name: 'last_visit',
          type: 'rollup' as const,
          relationshipField: 'visits',
          relatedField: 'visited_on',
          aggregation: 'max' as const,
        },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'visits',
      fields: [
        {
          id: 1,
          name: 'patient_id',
          type: 'relationship' as const,
          relatedTable: 'patients',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'visited_on', type: 'date' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      id: '40',
      name: 'patient',
      path: '/patients/:slug',
      collection: { table: 'patients', slugField: 'slug' },
      meta: { lang: 'en-GB', title: '$record.name', description: 'A patient of the clinic' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'visits' },
          content: 'First visit $record.first_visit, last visit $record.last_visit',
        },
      ],
    },
  ],
}

/** Ana's two visits on `dialect`, her page read, and the records API as the control. */
const expectVisitDaysOnEachEngine = async ({
  startServerWithSchema,
  page,
  request,
  executeQuery,
}: {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}) => {
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: Ana's two visits, on 15 January and 2 March, on this engine
    // — the PostgreSQL server running west of UTC
    await startServerWithSchema(patientVisitsSchema, {
      freshDatabase: true,
      databaseEngine: dialect,
      ...(dialect === 'postgres' && { env: { TZ: 'America/Los_Angeles' } }),
    })
    await executeQuery([
      "INSERT INTO patients (slug, name) VALUES ('ana-ferreira', 'Ana Ferreira')",
      "INSERT INTO visits (patient_id, visited_on) VALUES (1, '2026-03-02'), (1, '2026-01-15')",
    ])

    // WHEN: the receptionist opens Ana's page
    await page.goto('/patients/ana-ferreira')
    await expect(page.getByRole('heading', { name: 'Ana Ferreira' })).toBeVisible()

    // THEN: both visits read as days, never as an instant
    await expect(page.getByTestId('visits'), dialect).toHaveText(
      'First visit 2026-01-15, last visit 2026-03-02'
    )

    // AND (control): the records API reads the same days on this engine
    const answer = await request.get('/api/tables/patients/records/1')
    expect(answer.status(), dialect).toBe(200)
    const { fields } = (await answer.json()) as {
      fields: { first_visit: unknown; last_visit: unknown }
    }
    expect(fields, dialect).toMatchObject({
      first_visit: '2026-01-15',
      last_visit: '2026-03-02',
    })
  }
}

test.describe('US-PAGES-COLLECTION-PAGES: a day stays a day on a record page', () => {
  test(
    'APP-PAGES-COLLECTION-031: a MIN or MAX rollup over a date field prints the same calendar day on a record page on PostgreSQL and on SQLite, as the records API reads it, whatever the server time zone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: Ana's two visits on each engine, PostgreSQL west of UTC
      // WHEN: the receptionist opens Ana's page
      // THEN: both visits read as the days the records API reads
      await expectVisitDaysOnEachEngine({ startServerWithSchema, page, request, executeQuery })
    }
  )
})

// ════════════════════════════════════════════════════════════════════════
// One record, a slug per language
//
// An architecture studio publishes each case study once, with a French slug
// and an English slug on the same record. `slugField` names one field per
// language beside a `path` per language whose segment, in each language, is
// named after that language's field. Each address reads its record by its
// own language's field, and both addresses of one record are paired as
// hreflang alternates, by the language switcher and in the sitemap.
// ════════════════════════════════════════════════════════════════════════

/** The public origin the per-language slug specs declare through `BASE_URL`. */
const STUDIO_ORIGIN = 'https://atelier-terre.example'

/**
 * The studio's bilingual site: one `cases` table with `slug_fr` and
 * `slug_en`, both unique, and one case-study page per language.
 */
const caseStudiesApp = () => ({
  name: 'atelier-terre',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug_fr', type: 'single-line-text' as const, unique: true },
        { id: 3, name: 'slug_en', type: 'single-line-text' as const, unique: true },
        { id: 4, name: 'reference', type: 'integer' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  components: [
    {
      name: 'language-switcher',
      type: 'language-switcher' as const,
      props: { variant: 'dropdown' },
    },
  ],
  pages: [
    {
      name: 'case-study',
      path: { fr: '/cas/:slug_fr', en: '/cases/:slug_en' },
      collection: { table: 'cases', slugField: { fr: 'slug_fr', en: 'slug_en' } },
      meta: { title: '$record.title', description: 'A case study of the studio' },
      components: [
        { component: 'language-switcher' },
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'case-reference' },
          content: 'Case $record.reference',
        },
      ],
    },
  ],
})

/**
 * Three case studies: the Lyon school, published in both languages; the
 * Bordeaux winery, with no English slug yet; the Bristol harbour office, with
 * no French slug yet.
 */
const seedCaseStudies = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "cases" (title, slug_fr, slug_en, reference)
     VALUES
       ('Lyon school retrofit', 'renovation-ecole-lyon', 'lyon-school-retrofit', 101),
       ('Bordeaux winery', 'chai-bordelais', '', 102),
       ('Bristol harbour office', NULL, 'bristol-harbour-office', 103)`
  )
}

/** The Lyon school's two addresses, as every pairing surface must list them. */
const lyonSchoolPairing = {
  'en-US': `${STUDIO_ORIGIN}/en/cases/lyon-school-retrofit`,
  'fr-FR': `${STUDIO_ORIGIN}/fr/cas/renovation-ecole-lyon`,
  'x-default': `${STUDIO_ORIGIN}/en/cases/lyon-school-retrofit`,
}

/** The `hreflang → href` alternates the page's `<head>` declares. */
const htmlAlternates = async (page: Page): Promise<Readonly<Record<string, string>>> => {
  const pairs = await page
    .locator('link[rel="alternate"][hreflang]')
    .evaluateAll((nodes) =>
      nodes.map((node) => [node.getAttribute('hreflang') ?? '', node.getAttribute('href') ?? ''])
    )
  return Object.fromEntries(pairs)
}

/** The `hreflang → href` alternates the sitemap lists under the entry whose `<loc>` is `loc`. */
const sitemapAlternates = (sitemap: string, loc: string): Readonly<Record<string, string>> => {
  const entry = sitemap.split('<url>').find((block) => block.includes(`<loc>${loc}</loc>`))
  return Object.fromEntries(
    [...(entry ?? '').matchAll(/hreflang="([^"]+)"\s+href="([^"]+)"/g)].map((match) => [
      match[1]!,
      match[2]!,
    ])
  )
}

/** What `sovrium validate` answers for `config`. */
const validateConfig = async (
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The studio app with its case-study page's `path` and `slugField` replaced. */
const caseStudiesAppWith = (overrides: {
  readonly path?: unknown
  readonly slugField?: unknown
  readonly fields?: ReadonlyArray<Record<string, unknown>>
  readonly unique?: ReadonlyArray<{ readonly fields: readonly string[] }>
}): Record<string, unknown> => {
  const app = caseStudiesApp()
  const casePage = app.pages[0]!
  const table = app.tables[0]!
  return {
    ...app,
    tables: [
      {
        ...table,
        ...(overrides.fields !== undefined && { fields: overrides.fields }),
        ...(overrides.unique !== undefined && { unique: overrides.unique }),
      },
    ],
    pages: [
      {
        ...casePage,
        ...(overrides.path !== undefined && { path: overrides.path }),
        collection: {
          ...casePage.collection,
          ...(overrides.slugField !== undefined && { slugField: overrides.slugField }),
        },
      },
    ],
  }
}

test.describe('US-PAGES-COLLECTION-PAGES: one record, a slug per language', () => {
  test(
    'APP-PAGES-COLLECTION-032: with a slug field per language beside a path per language, each language’s address finds its record by that language’s field, and the other language’s slug answers 404 there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's case studies, each with a French and an English slug
      await startServerWithSchema(caseStudiesApp(), { env: { BASE_URL: STUDIO_ORIGIN } })
      await seedCaseStudies(executeQuery)

      // WHEN: a French reader opens the Lyon school by its French slug
      const french = await page.goto('/fr/cas/renovation-ecole-lyon')

      // THEN: the Lyon school is served, in French
      expect(french?.status()).toBe(200)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Lyon school retrofit' })
      ).toBeVisible()
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')

      // WHEN: an English reader opens the same case study by its English slug
      const english = await page.goto('/en/cases/lyon-school-retrofit')

      // THEN: the same record is served, in English
      expect(english?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // AND: a slug is read only by its own language's field — the English
      //      slug under the French address, and the reverse, are not found
      for (const path of ['/fr/cas/lyon-school-retrofit', '/en/cases/renovation-ecole-lyon']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 404`).toBe(404)
      }

      // AND (control): a slug no record holds is not found either
      expect((await page.request.get('/en/cases/paris-library')).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-COLLECTION-033: each language of a record with a slug per language lists the other language’s address as its hreflang alternate, x-default on the default language, and the language switcher leads there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's case studies, on a site that declares its public origin
      await startServerWithSchema(caseStudiesApp(), { env: { BASE_URL: STUDIO_ORIGIN } })
      await seedCaseStudies(executeQuery)

      // WHEN: a crawler reads the Lyon school in each language
      // THEN: both advertise the same record's two addresses, each built from
      //       its own language's slug, and x-default the English one
      for (const path of ['/en/cases/lyon-school-retrofit', '/fr/cas/renovation-ecole-lyon']) {
        await page.goto(path)
        expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(lyonSchoolPairing)
      }

      // AND: no alternate carries one language's slug under the other's path
      const hrefs = Object.values(await htmlAlternates(page))
      expect(hrefs).not.toContain(`${STUDIO_ORIGIN}/en/cases/renovation-ecole-lyon`)
      expect(hrefs).not.toContain(`${STUDIO_ORIGIN}/fr/cas/lyon-school-retrofit`)

      // WHEN: an English reader of the Lyon school picks Français in the switcher
      await page.goto('/en/cases/lyon-school-retrofit')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: they land on the French slug of the same case study
      await expect(page).toHaveURL(/\/fr\/cas\/renovation-ecole-lyon$/)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
    }
  )

  test(
    'APP-PAGES-COLLECTION-034: the sitemap lists each record’s two addresses, built from its two slug fields, each with the other as its alternate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's case studies, on a site that declares its public origin
      await startServerWithSchema(caseStudiesApp(), { env: { BASE_URL: STUDIO_ORIGIN } })
      await seedCaseStudies(executeQuery)

      // WHEN: a crawler reads the sitemap
      const response = await page.request.get('/sitemap.xml')
      expect(response.status()).toBe(200)
      const sitemap = await response.text()

      // THEN: the Lyon school's French and English addresses are both listed,
      //       each pairing the two
      expect(sitemapAlternates(sitemap, `${STUDIO_ORIGIN}/en/cases/lyon-school-retrofit`)).toEqual(
        lyonSchoolPairing
      )
      expect(sitemapAlternates(sitemap, `${STUDIO_ORIGIN}/fr/cas/renovation-ecole-lyon`)).toEqual(
        lyonSchoolPairing
      )

      // AND: no address carries one language's slug under the other's path
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/renovation-ecole-lyon<`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/lyon-school-retrofit<`)
    }
  )

  test(
    'APP-PAGES-COLLECTION-035: a record whose slug is empty in one language has no page in that language, lists no alternate there and is left out of the sitemap there, and keeps its page in the other language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the Bordeaux winery has no English slug yet (empty text), and
      //        the Bristol harbour office no French slug yet (no value)
      await startServerWithSchema(caseStudiesApp(), { env: { BASE_URL: STUDIO_ORIGIN } })
      await seedCaseStudies(executeQuery)

      // WHEN: a French reader opens the winery
      const winery = await page.goto('/fr/cas/chai-bordelais')

      // THEN: its French page is served, and every alternate it lists is itself
      expect(winery?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 102')
      const wineryAlternates = Object.values(await htmlAlternates(page))
      expect(wineryAlternates.length).toBeGreaterThan(0)
      for (const href of wineryAlternates) {
        expect(href, `alternate ${href} must be the winery's French page`).toBe(
          `${STUDIO_ORIGIN}/fr/cas/chai-bordelais`
        )
      }

      // WHEN: an English reader opens the harbour office
      const harbour = await page.goto('/en/cases/bristol-harbour-office')

      // THEN: its English page is served, and every alternate it lists is itself
      expect(harbour?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 103')
      for (const href of Object.values(await htmlAlternates(page))) {
        expect(href, `alternate ${href} must be the harbour office's English page`).toBe(
          `${STUDIO_ORIGIN}/en/cases/bristol-harbour-office`
        )
      }

      // AND: neither has a page in the language it has no slug for — the
      //      other language's slug is not a stand-in
      for (const path of ['/en/cases/chai-bordelais', '/fr/cas/bristol-harbour-office']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 404`).toBe(404)
      }

      // AND: the sitemap lists each one's existing address only, and never an
      //      address left empty where a slug is missing
      const sitemap = await (await page.request.get('/sitemap.xml')).text()
      expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/fr/cas/chai-bordelais</loc>`)
      expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/en/cases/bristol-harbour-office</loc>`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/<`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/<`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/chai-bordelais`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/bristol-harbour-office`)
    }
  )

  test(
    'APP-PAGES-COLLECTION-036: sovrium validate refuses a slug field per language naming a language the app does not declare, a field the table does not have, or a field that is not single-line text, naming the page, the language and the field',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN (control): the studio app, both slug fields unique, validates cleanly
      const accepted = await validateConfig(caseStudiesApp())
      expect(accepted.stderr).toBe('')
      expect(accepted.exitCode).toBe(0)

      // WHEN: the slug field map also names German, which the app does not declare
      const undeclared = await validateConfig(
        caseStudiesAppWith({ slugField: { fr: 'slug_fr', en: 'slug_en', de: 'slug_de' } })
      )

      // THEN: it is refused, naming the page, the language, its field and the
      //       languages the app declares
      expect(undeclared.exitCode).toBe(1)
      expect(undeclared.stderr).toContain('Page "case-study"')
      expect(undeclared.stderr).toContain('language "de" (slug_de)')
      expect(undeclared.stderr).toContain('languages.supported declares en, fr')

      // WHEN: the English slug field names a field the cases table does not have
      const missing = await validateConfig(
        caseStudiesAppWith({
          path: { fr: '/cas/:slug_fr', en: '/cases/:slug_english' },
          slugField: { fr: 'slug_fr', en: 'slug_english' },
        })
      )

      // THEN: it is refused, naming the page, the language, the field and the table
      expect(missing.exitCode).toBe(1)
      expect(missing.stderr).toContain('Page "case-study"')
      expect(missing.stderr).toContain('language "en"')
      expect(missing.stderr).toContain('slug_english')
      expect(missing.stderr).toContain('"cases"')

      // WHEN: the English slug field names the integer case reference
      const notText = await validateConfig(
        caseStudiesAppWith({
          path: { fr: '/cas/:slug_fr', en: '/cases/:reference' },
          slugField: { fr: 'slug_fr', en: 'reference' },
        })
      )

      // THEN: it is refused, naming the field and the type a slug field needs
      expect(notText.exitCode).toBe(1)
      expect(notText.stderr).toContain('Page "case-study"')
      expect(notText.stderr).toContain('language "en"')
      expect(notText.stderr).toContain('reference')
      expect(notText.stderr).toContain('single-line-text')
    }
  )

  test(
    'APP-PAGES-COLLECTION-037: sovrium validate refuses a slug field per language beside a plain path, beside a path naming other languages, or whose language’s path lacks that field’s segment, naming the page and the language',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the studio app, its case-study page reading a slug field per language
      // WHEN: the slug field map sits beside one path shared by every language
      const plainPath = await validateConfig(caseStudiesAppWith({ path: '/cases/:slug_en' }))

      // THEN: it is refused, naming the page and saying a path per language is needed
      expect(plainPath.exitCode).toBe(1)
      expect(plainPath.stderr).toContain('Page "case-study"')
      expect(plainPath.stderr).toContain('path per language')

      // WHEN: the path names English and French, but the slug field map French only
      const fewerLanguages = await validateConfig(
        caseStudiesAppWith({ slugField: { fr: 'slug_fr' } })
      )

      // THEN: it is refused, naming the language that has a path but no slug field
      expect(fewerLanguages.exitCode).toBe(1)
      expect(fewerLanguages.stderr).toContain('Page "case-study"')
      expect(fewerLanguages.stderr).toContain('language "en"')

      // WHEN: the French path's segment is not named after the French slug field
      const wrongSegment = await validateConfig(
        caseStudiesAppWith({ path: { fr: '/cas/:slug', en: '/cases/:slug_en' } })
      )

      // THEN: it is refused, naming the language, its path and the segment it needs
      expect(wrongSegment.exitCode).toBe(1)
      expect(wrongSegment.stderr).toContain('Page "case-study"')
      expect(wrongSegment.stderr).toContain('language "fr"')
      expect(wrongSegment.stderr).toContain('/cas/:slug')
      expect(wrongSegment.stderr).toContain(':slug_fr')

      // AND (control): one shared slug field beside a path per language stays valid
      const shared = await validateConfig(
        caseStudiesAppWith({
          path: { fr: '/cas/:slug_fr', en: '/cases/:slug_fr' },
          slugField: 'slug_fr',
        })
      )
      expect(shared.exitCode).toBe(0)
    }
  )

  test(
    'APP-PAGES-COLLECTION-038: sovrium validate accepts a slug field per language that is not unique, and prints one warning naming the page, the language and the field',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the French slug is unique through the table's `unique` list, and
      //        the English slug field is not unique at all
      const app = caseStudiesAppWith({
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'slug_fr', type: 'single-line-text' },
          { id: 3, name: 'slug_en', type: 'single-line-text' },
          { id: 4, name: 'reference', type: 'integer' },
        ],
        unique: [{ fields: ['slug_fr'] }],
      })

      // WHEN: `sovrium validate` reads it
      const outcome = await validateConfig(app)

      // THEN: the configuration is valid
      expect(outcome.exitCode).toBe(0)

      // AND: exactly one warning names the page, the English language and its field
      const warnings = outcome.stderr.split('\n').filter((line) => line.startsWith('Warning:'))
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('Page "case-study"')
      expect(warnings[0]).toContain('language "en"')
      expect(warnings[0]).toContain('slug_en')
      expect(warnings[0]).toContain('unique')
    }
  )
})

// ════════════════════════════════════════════════════════════════════════
// One translatable slug field (ADR-052 amendment A1)
//
// The same studio, with one `slug` field that is translatable and unique in
// each language instead of two plain fields. `slugField` names it once, as a
// plain string, beside a `path` per language carrying the same `:slug`
// segment. In each language the page reads the record by that language's
// value, never through the read fallback: a record with no value in a
// language has no page there. Every pairing surface reads the same address
// computation as the per-language map form, so the expectations below are
// the map form's (`lyonSchoolPairing`).
// ════════════════════════════════════════════════════════════════════════

/** The studio's site with one translatable slug, unique in each language, named once. */
const translatableSlugApp = (
  slug: { readonly unique?: boolean } = { unique: true },
  slugField: unknown = 'slug'
): Record<string, unknown> => {
  const app = caseStudiesApp()
  const casePage = app.pages[0]!
  return {
    ...app,
    tables: [
      {
        ...app.tables[0]!,
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          {
            id: 2,
            name: 'slug',
            type: 'single-line-text',
            translatable: true,
            ...(slug.unique === true ? { unique: true } : {}),
          },
          { id: 4, name: 'reference', type: 'integer' },
        ],
      },
    ],
    pages: [
      {
        ...casePage,
        path: { fr: '/cas/:slug', en: '/cases/:slug' },
        collection: { ...casePage.collection, slugField },
      },
    ],
  }
}

/**
 * The same three case studies, each slug a map: the Lyon school in both
 * languages, the Bordeaux winery in French only, the Bristol harbour office in
 * English only.
 */
const seedTranslatableCaseStudies = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery(
    `INSERT INTO "cases" (title, slug, reference)
     VALUES
       ('Lyon school retrofit', '{"en":"lyon-school-retrofit","fr":"renovation-ecole-lyon"}', 101),
       ('Bordeaux winery', '{"fr":"chai-bordelais"}', 102),
       ('Bristol harbour office', '{"en":"bristol-harbour-office"}', 103)`
  )
}

/**
 * Boot the studio with one translatable slug field and seed its case studies,
 * on the engine and database posture the caller names (PostgreSQL on the
 * worker's database when it names none).
 */
const bootTranslatableStudio = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  executeQuery: ExecuteQueryFn,
  posture: { readonly freshDatabase?: boolean; readonly databaseEngine?: 'sqlite' } = {}
) => {
  await startServerWithSchema(
    translatableSlugApp() as Parameters<ServerFixtures['startServerWithSchema']>[0],
    { ...posture, env: { BASE_URL: STUDIO_ORIGIN } }
  )
  await seedTranslatableCaseStudies(executeQuery)
}

/** APP-PAGES-COLLECTION-039: each language's address finds the Lyon school by that language's slug only. */
const expectTranslatableSlugResolves = async (page: Page) => {
  expect((await page.goto('/fr/cas/renovation-ecole-lyon'))?.status()).toBe(200)
  await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
  expect((await page.goto('/en/cases/lyon-school-retrofit'))?.status()).toBe(200)
  await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  for (const path of ['/fr/cas/lyon-school-retrofit', '/en/cases/renovation-ecole-lyon']) {
    const response = await page.request.get(path, { maxRedirects: 0 })
    expect(response.status(), `${path} must answer 404`).toBe(404)
  }
}

/** APP-PAGES-COLLECTION-040: alternates, switcher and sitemap pair the Lyon school's two addresses. */
const expectTranslatableSlugPairs = async (page: Page) => {
  for (const path of ['/en/cases/lyon-school-retrofit', '/fr/cas/renovation-ecole-lyon']) {
    await page.goto(path)
    expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(lyonSchoolPairing)
  }
  await page.goto('/en/cases/lyon-school-retrofit')
  await page.locator('[data-testid="language-switcher"]').click()
  await page.locator('[data-testid="language-option-fr-FR"]').click()
  await expect(page).toHaveURL(/\/fr\/cas\/renovation-ecole-lyon$/)
  await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
  const sitemap = await (await page.request.get('/sitemap.xml')).text()
  for (const loc of Object.values(lyonSchoolPairing)) {
    expect(sitemapAlternates(sitemap, loc), `sitemap pairs of ${loc}`).toEqual(lyonSchoolPairing)
  }
}

test.describe('US-PAGES-COLLECTION-PAGES: one translatable slug field', () => {
  test(
    'APP-PAGES-COLLECTION-039: with slugField naming one translatable field beside a path per language, each language’s address finds its record by that language’s value, and the other language’s value answers 404 there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's case studies, each with one translatable slug
      await bootTranslatableStudio(startServerWithSchema, executeQuery)

      // WHEN: a French reader opens the Lyon school by its French slug
      const french = await page.goto('/fr/cas/renovation-ecole-lyon')

      // THEN: the Lyon school is served, in French
      expect(french?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')

      // WHEN: an English reader opens the same case study by its English slug
      const english = await page.goto('/en/cases/lyon-school-retrofit')

      // THEN: the same record is served, in English
      expect(english?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // AND: each address reads its own language's value only
      for (const path of ['/fr/cas/lyon-school-retrofit', '/en/cases/renovation-ecole-lyon']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 404`).toBe(404)
      }
    }
  )

  test(
    'APP-PAGES-COLLECTION-040: a record read through one translatable slug field lists its other language’s address as its hreflang alternate, x-default on the default language, in the language switcher and in the sitemap, as the per-language map form does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's case studies, on a site that declares its public origin
      await bootTranslatableStudio(startServerWithSchema, executeQuery)

      // WHEN: a crawler reads the Lyon school in each language
      // THEN: both advertise the record's two addresses, x-default the English one
      for (const path of ['/en/cases/lyon-school-retrofit', '/fr/cas/renovation-ecole-lyon']) {
        await page.goto(path)
        expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(lyonSchoolPairing)
      }

      // WHEN: an English reader of the Lyon school picks Français in the switcher
      await page.goto('/en/cases/lyon-school-retrofit')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: they land on the French slug of the same case study
      await expect(page).toHaveURL(/\/fr\/cas\/renovation-ecole-lyon$/)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 101')

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await page.request.get('/sitemap.xml')).text()

      // THEN: both addresses are listed, each pairing the two
      expect(sitemapAlternates(sitemap, `${STUDIO_ORIGIN}/en/cases/lyon-school-retrofit`)).toEqual(
        lyonSchoolPairing
      )
      expect(sitemapAlternates(sitemap, `${STUDIO_ORIGIN}/fr/cas/renovation-ecole-lyon`)).toEqual(
        lyonSchoolPairing
      )
    }
  )

  test(
    'APP-PAGES-COLLECTION-041: a record whose translatable slug has no value in one language has no page there, even where the read fallback would give it one, lists no alternate there and is left out of the sitemap there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the winery has a French slug only, the harbour office an English slug only
      await bootTranslatableStudio(startServerWithSchema, executeQuery)

      // WHEN: an English reader opens the harbour office
      const harbour = await page.goto('/en/cases/bristol-harbour-office')

      // THEN: its English page is served, and every alternate it lists is itself
      expect(harbour?.status()).toBe(200)
      await expect(page.getByTestId('case-reference')).toHaveText('Case 103')
      const harbourAlternates = Object.values(await htmlAlternates(page))
      expect(harbourAlternates.length).toBeGreaterThan(0)
      for (const href of harbourAlternates) {
        expect(href).toBe(`${STUDIO_ORIGIN}/en/cases/bristol-harbour-office`)
      }

      // AND: neither has a page in the language it has no value for — the
      //      English value the read fallback gives a French reader is no
      //      French address, and neither is the French value in English
      for (const path of ['/fr/cas/bristol-harbour-office', '/en/cases/chai-bordelais']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 404`).toBe(404)
      }

      // AND: the sitemap lists each one's existing address only
      const sitemap = await (await page.request.get('/sitemap.xml')).text()
      expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/fr/cas/chai-bordelais</loc>`)
      expect(sitemap).toContain(`<loc>${STUDIO_ORIGIN}/en/cases/bristol-harbour-office</loc>`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/en/cases/chai-bordelais`)
      expect(sitemap).not.toContain(`${STUDIO_ORIGIN}/fr/cas/bristol-harbour-office`)
    }
  )

  test(
    'APP-PAGES-COLLECTION-042: sovrium validate refuses a per-language slugField map naming a translatable field, naming the page, the language and the field, and accepts one translatable slug field named once, warning once when it is not unique',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the studio whose page names the translatable slug once per language
      // (not unique, so the only thing wrong is the map naming it)
      const mixed = await validateConfig(
        translatableSlugApp({ unique: false }, { fr: 'slug', en: 'slug' })
      )

      // THEN: it is refused, naming the page, a language and the field
      expect(mixed.exitCode).toBe(1)
      expect(mixed.stderr).toContain('Page "case-study"')
      expect(mixed.stderr).toMatch(/language "(fr|en)"/)
      expect(mixed.stderr).toContain('slug')
      expect(mixed.stderr).toMatch(/translatable/)

      // WHEN: the page names the unique translatable slug once
      const named = await validateConfig(translatableSlugApp({ unique: true }))

      // THEN: the configuration is valid and warns about nothing
      expect(named.exitCode, named.stderr).toBe(0)
      expect(named.stderr.split('\n').filter((line) => line.startsWith('Warning:'))).toEqual([])

      // WHEN: the translatable slug it names is not unique
      const loose = await validateConfig(translatableSlugApp({ unique: false }))

      // THEN: it is valid, with exactly one warning naming the page and the field
      expect(loose.exitCode, loose.stderr).toBe(0)
      const warnings = loose.stderr.split('\n').filter((line) => line.startsWith('Warning:'))
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('Page "case-study"')
      expect(warnings[0]).toContain('slug')
      expect(warnings[0]).toContain('unique')
    }
  )
})
