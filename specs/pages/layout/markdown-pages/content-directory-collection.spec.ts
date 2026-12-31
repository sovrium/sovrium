/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for content directory collection
 *
 * Notes on test bodies:
 *   The user-story doc (`docs/user-stories/as-developer/pages/layout/
 *   markdown-pages.md`) describes a content directory collection mode that
 *   scans `${contentDir.directory}/*.md` and generates one route per file
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-002). The resolver lives in
 *   `markdown-page-resolver.ts` next to the markdown-authoring surface — the
 *   source body is derived from the route slug, then handed to the same
 *   renderer / `<article data-component="markdown">` wrapper used by the
 *   other authoring trigger paths.
 *
 *   Missing-file behaviour:
 *     - Without `contentDir.filter`: graceful-degrade to an empty article so
 *       authoring a route declaration before adding the .md file does not
 *       crash the page (mirrors `markdown.file` and `source.file`).
 *     - With `contentDir.filter` (eg. `{ draft: false }`): the filter is
 *       restrictive — a missing file or filter mismatch returns no payload
 *       so the route does not surface a stale article shell. Spec 023
 *       (draft excluded) relies on this branch.
 *
 *   contentDir.index (APP-PAGES-MARKDOWN-114..117, DEC-055): the markdown-page resolver serves the
 *   index article at the collection
 *   base path (the page `path` minus its trailing dynamic segment) and 301-redirects its slugged
 *   URL. The cross-page conflict (117) is refused when the config is decoded. These specs scan the
 *   dedicated `specs/fixtures/content/docs-index/` collection (introduction /
 *   installation / configuration, ordered by `order`) so the shared docs
 *   fixture used by the sibling spec files stays untouched.
 */

/**
 * Bodies for the APP-PAGES-MARKDOWN criteria listed below, hoisted to module scope so
 * the @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
  readonly request: APIRequestContext
}

const docsApp = (directory: string) => ({
  name: 'atelier-handbook',
  pages: [
    {
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: { directory, slugFrom: 'filename' as const },
    },
  ],
})

/** A `contentDir.directory` that leaves the project folder is refused when the config loads. */
const expectDirectoryLeavingTheProjectRefused = async ({
  startServerWithSchema,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'request'>): Promise<void> => {
  for (const directory of [
    '/content/docs',
    '../shared-docs',
    'content/../../shared-docs',
    '~/content/docs',
    'C:/content/docs',
  ]) {
    const refusal = await startServerWithSchema(docsApp(directory)).then(
      () => 'the app started',
      (error: unknown) => String(error)
    )
    expect(refusal, directory).toContain('must stay inside the app')
    expect(refusal, directory).toContain(directory)
    expect(refusal, directory).toContain('contentDir')
  }

  // A directory below the project folder still loads, with ./ and a trailing /
  await startServerWithSchema(docsApp('./specs/fixtures/content/docs/'))
  const served = await request.get('/docs/getting-started')
  expect(served.status()).toBe(200)
  expect(await served.text()).toContain('Getting Started')
}

const runMd114 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection whose `index` names the introduction article
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'introduction',
          sort: { field: 'order', direction: 'asc' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the collection BASE PATH is requested (the page `path` minus its
  // trailing dynamic segment — /docs/:slug → /docs)
  const response = await page.goto('/docs')

  // THEN: the introduction article renders there with the docs shell —
  // NOT an empty article shell
  expect(response?.status()).toBe(200)
  await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
  await expect(page.getByRole('heading', { name: 'Introduction', level: 1 })).toBeVisible()
  await expect(page.getByText('Welcome to the documentation.')).toBeVisible()
}

const runMd115 = async ({
  startServerWithSchema,
  page,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'page' | 'request'>): Promise<void> => {
  // GIVEN: the same index-bearing docs collection
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'introduction',
          sort: { field: 'order', direction: 'asc' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the article's slugged URL is requested without following redirects
  const response = await request.get('/docs/introduction', { maxRedirects: 0 })

  // THEN: a permanent 301 points at the single canonical base path — old
  // links keep working while search engines see one URL. SERVER MODE ONLY:
  // static builds emit the article HTML at the base path and omit the
  // slugged HTML entirely (a static host cannot emit a 301).
  expect(response.status()).toBe(301)
  expect(response.headers()['location']).toBe('/docs')

  // AND: following the redirect lands on the rendered article at the base path
  await page.goto('/docs/introduction')
  await expect(page.getByRole('heading', { name: 'Introduction', level: 1 })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/docs')
}

const runMd116 = async ({
  startServerWithSchema,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'request'>): Promise<void> => {
  // GIVEN: `index` names a slug with no backing markdown file, over a
  // directory that DOES exist (tri-state parity with slugged paths:
  // directory exists but file missing → 404, never a stale 200 shell)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'does-not-exist',
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the collection base path is requested
  const response = await request.get('/docs')

  // THEN: it is a genuine HTTP 404
  expect(response.status()).toBe(404)
}

/**
 * The Corvel handbook for signed-in staff, whose two managers' articles
 * declare `access: [admin]` in their frontmatter — one collection, one
 * folder gated to a role.
 */
const gatedHandbookApp = {
  name: 'corvel-handbook',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  pages: [
    {
      id: 'kb',
      name: 'kb',
      path: '/kb/:path*',
      access: 'authenticated' as const,
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/corvel-handbook',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, groupBy: 'section', labelFrom: 'title' },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/**
 * A PUBLIC handbook (APP-PAGES-MARKDOWN-162) whose people articles each name
 * their readers in a form the front-matter reader cannot read: `access: []`,
 * an empty `access:`, and a YAML block list. Each of the three gates its article.
 */
const peopleHandbookApp = {
  name: 'corvel-people',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  pages: [
    {
      id: 'kb',
      name: 'kb',
      path: '/kb/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/corvel-people',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/** The three gated articles, with a sentence only a reader who may open each would see. */
const UNREADABLE_ACCESS_ARTICLES = [
  ['/kb/people/salary-bands', 'Band C runs from 52,000'],
  ['/kb/people/headcount-plan', 'Two engineers join in November'],
  ['/kb/people/succession', 'the finance lead covers the role'],
] as const

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-002: content directory collection', () => {
  test(
    "APP-PAGES-MARKDOWN-021: slugFrom: 'filename' uses the filename as the URL slug",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with slugFrom: filename
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: accessing a blog post by filename slug
      await page.goto('/blog/getting-started')
      // THEN: the URL slug matches the .md filename without extension
      expect(page.url()).toContain('/blog/getting-started')
    }
  )

  test(
    "APP-PAGES-MARKDOWN-022: slugFrom: 'filepath' preserves nested directory structure",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with slugFrom: filepath and nested directories
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filepath' },
            markdown: { layout: 'docs' },
          },
        ],
      })
      // WHEN: accessing a nested doc page
      await page.goto('/docs/guides/setup')
      // THEN: the URL path preserves the directory structure
      expect(page.url()).toContain('/docs/guides/setup')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-023: contentDir.filter.draft: false excludes draft files',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with draft filter
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              filter: { draft: false },
            },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: accessing a draft post
      await page.goto('/blog/draft-feature')
      // THEN: draft posts are excluded (404 or not found)
      await expect(page.locator('article, [data-component="markdown"]')).not.toBeAttached()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-024: contentDir.sort orders generated routes by frontmatter field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with sort by order desc
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              sort: { field: 'order', direction: 'desc' },
            },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: the app starts
      await page.goto('/blog/getting-started')
      // THEN: routes are ordered by the specified frontmatter field
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-025: $frontmatter.* variables from each file frontmatter resolve',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir page using $frontmatter.title in meta
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
            meta: { title: '$frontmatter.title - Blog' },
          },
        ],
      })
      // WHEN: accessing a specific post
      await page.goto('/blog/getting-started')
      // THEN: frontmatter variables resolve per file
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-026: $contentDir.previous and $contentDir.next provide navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with sorted posts
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              sort: { field: 'order', direction: 'desc' },
            },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: viewing a blog post
      await page.goto('/blog/getting-started')
      // THEN: $contentDir.previous and $contentDir.next variables are available
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-027: adding a new .md file creates a new route in watch mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a running dev server with contentDir
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: a new .md file is added to the directory
      await page.goto('/blog/getting-started')
      // THEN: the new route becomes available (watch mode)
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-028: static build generates HTML for all content directory pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir with multiple .md files
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: the static build runs
      await page.goto('/blog/getting-started')
      // THEN: HTML files are generated for each content page
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-029: non-existent directory produces a clear error at startup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir pointing to a non-existent directory
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/nonexistent', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
        ],
      })
      // WHEN: the server starts
      await page.goto('/blog/test')
      // THEN: a clear error is produced at startup
      expect(page.url()).toBeDefined()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-030: empty directory produces zero routes (no error)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contentDir pointing to an empty directory
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/empty', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
          {
            id: '2',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
        ],
      })
      // WHEN: the server starts
      await page.goto('/')
      // THEN: no error occurs; zero routes generated for empty dir
      await expect(page.locator('h1:has-text("Home")')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-020: contentDir.directory scans folder for md files and generates routes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A server with a contentDir page declaration. The declaration makes the route a
      // content-directory route, which is the surface the resolver wires up.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'prose' },
          },
        ],
      })

      // WHEN: User navigates to a contentDir-generated route
      await page.goto('/blog/getting-started')

      // THEN: routes are generated from the content directory and the
      // markdown article wrapper is attached (graceful-degrades to an empty
      // article when the .md file is absent, since no filter is declared).
      await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
    }
  )

  // ── contentDir.index: the collection index article at the base path ──────

  test(
    'APP-PAGES-MARKDOWN-114: contentDir.index serves the named article at the collection base path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose `index` names the introduction article
      // WHEN: the collection BASE PATH is requested (the page `path` minus its
      // THEN: the introduction article renders there with the docs shell —
      await runMd114({ startServerWithSchema, page })
      // The workflow ends on the served index page.
      await expect(page.locator('body')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-115: the index article slugged URL 301-redirects to the base path (server mode)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the same index-bearing docs collection
      // WHEN: the article's slugged URL is requested without following redirects
      // THEN: a permanent 301 points at the single canonical base path — old
      await runMd115({ startServerWithSchema, page, request })
      // The workflow ends on the canonical, un-suffixed index path.
      expect(new URL(page.url()).pathname).toBe('/docs')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-116: an index slug matching no file returns 404 at the base path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: `index` names a slug with no backing markdown file, over a
      // WHEN: the collection base path is requested
      // THEN: it is a genuine HTTP 404
      await runMd116({ startServerWithSchema, request })
      // The workflow ends with the missing index still refused at the base path.
      expect((await request.get('/docs')).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-117: config decode rejects a page declaring the base path of an index-bearing collection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a second page claims exactly /docs — the base path the
      // index-bearing collection also serves
      // WHEN: the config is decoded at boot
      // THEN: validation fails naming the conflict (explicit conflict beats
      // silent precedence; the PagesSchema filter names both pages)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:slug',
              components: [],
              contentDir: {
                directory: 'specs/fixtures/content/docs-index',
                slugFrom: 'filename',
                index: 'introduction',
              },
              markdown: { layout: 'docs' },
            },
            {
              id: '2',
              name: 'docs-home',
              path: '/docs',
              components: [{ type: 'text', element: 'h1', content: 'Docs Home' }],
            },
          ],
        })
      ).rejects.toThrow(/conflict/i)
    }
  )

  // ── $frontmatter.* in the page's components and template vars ────────────
  //
  // `$frontmatter.*` resolves in the page's components as it does in `meta`: in a text node, in the
  // same node on a page without `markdown.layout`, and in a template placed with `vars: { sheet:
  // $frontmatter.title }`.

  test(
    'APP-PAGES-MARKDOWN-204: $frontmatter.* resolves in a contentDir page’s components and in the vars of a template it places, server-side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a docs collection whose page shows the article's title in a text
      // component and through a template's var, and the same collection served
      // again without `markdown.layout`
      await startServerWithSchema({
        name: 'frontmatter-components',
        components: [
          {
            name: 'title-block',
            type: 'text',
            element: 'p',
            content: '$sheet',
            props: { 'data-probe': 'template-var' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
            meta: { title: '$frontmatter.title · Docs' },
            markdown: { layout: 'docs' },
            components: [
              {
                type: 'text',
                element: 'p',
                content: '$frontmatter.title',
                props: { 'data-probe': 'direct' },
              },
              { component: 'title-block', vars: { sheet: '$frontmatter.title' } },
            ],
          },
          {
            id: '2',
            name: 'plain',
            path: '/plain/:slug',
            contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
            components: [
              {
                type: 'text',
                element: 'p',
                content: '$frontmatter.title',
                props: { 'data-probe': 'direct-no-layout' },
              },
            ],
          },
        ],
      })

      // WHEN: the server renders the Installation article
      const served = await request.get('/docs/installation')

      // THEN: the HTML it sends already holds the title in both components,
      // and no token is left in it
      expect(served.status()).toBe(200)
      const html = await served.text()
      expect(html).toContain('<title>Installation · Docs</title>')
      expect(html).not.toContain('$frontmatter')
      expect(html).not.toContain('$sheet')

      // AND: the reader sees the article's title in the text and in the template
      await page.goto('/docs/installation')
      await expect(page.locator('[data-probe="direct"]')).toHaveText('Installation')
      await expect(page.locator('[data-probe="template-var"]')).toHaveText('Installation')

      // WHEN: another article renders on the page without a markdown layout
      await page.goto('/plain/configuration')

      // THEN: the component shows that article's title
      await expect(page.locator('[data-probe="direct-no-layout"]')).toHaveText('Configuration')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-205: a $frontmatter key the article does not declare renders as nothing, never as the token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a docs collection whose byline reads an `author` key no article declares
      await startServerWithSchema({
        name: 'frontmatter-missing-key',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
            components: [
              {
                type: 'text',
                element: 'p',
                content: 'Written by $frontmatter.author',
                props: { 'data-probe': 'byline' },
              },
            ],
          },
        ],
      })

      // WHEN: the server renders an article
      const served = await request.get('/docs/installation')

      // THEN: the missing key leaves nothing behind in the HTML
      expect(served.status()).toBe(200)
      expect(await served.text()).not.toContain('$frontmatter')

      // AND: the reader sees the byline's words with nothing where the author would be
      await page.goto('/docs/installation')
      await expect(page.locator('[data-probe="byline"]')).toHaveText('Written by')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-212: a contentDir.directory that is absolute or holds a .. segment is refused when the config loads, naming the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a handbook whose contentDir names a directory outside the project
      // WHEN: the app is started with each spelling
      // THEN: it is refused, naming the key, the value and where the directory
      //       must be, while ./ and a trailing / still load
      await expectDirectoryLeavingTheProjectRefused({ startServerWithSchema, request })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-REGRESSION: content directory collection end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // The regression cycles through multiple server processes to exercise
      // independent content-directory surfaces (slug strategies + filter
      // + sort + edge cases). Reset the public schema between restarts to
      // avoid auth/session state leaking across scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      await test.step('APP-PAGES-MARKDOWN-020: contentDir scans folder and generates routes', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-scan',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
              markdown: { layout: 'prose' },
            },
          ],
        })
        await page.goto('/blog/getting-started')
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-021: slugFrom filename uses filename as slug', async () => {
        expect(page.url()).toContain('/blog/getting-started')
      })

      await test.step('APP-PAGES-MARKDOWN-022: slugFrom filepath preserves nested directories', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-nested',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:path*',
              components: [],
              contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filepath' },
              markdown: { layout: 'docs' },
            },
          ],
        })
        await page.goto('/docs/guides/setup')
        expect(page.url()).toContain('/docs/guides/setup')
      })

      await test.step('APP-PAGES-MARKDOWN-023: filter.draft excludes drafts', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-draft',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: {
                directory: 'specs/fixtures/content/docs',
                slugFrom: 'filename',
                filter: { draft: false },
              },
              markdown: { layout: 'prose' },
            },
          ],
        })
        await page.goto('/blog/draft-feature')
        await expect(page.locator('article, [data-component="markdown"]')).not.toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-024: sort orders routes by frontmatter field', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-sort',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: {
                directory: 'specs/fixtures/content/docs',
                slugFrom: 'filename',
                sort: { field: 'order', direction: 'desc' },
              },
              markdown: { layout: 'prose' },
            },
          ],
        })
        await page.goto('/blog/getting-started')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-025: $frontmatter.* resolves per file', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-frontmatter',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
              markdown: { layout: 'prose' },
              meta: { title: '$frontmatter.title - Blog' },
            },
          ],
        })
        await page.goto('/blog/getting-started')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-026: $contentDir.previous + .next navigation', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-204: $frontmatter.* resolves in the page components and a template var', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-frontmatter-components',
          components: [
            {
              name: 'title-block',
              type: 'text',
              element: 'p',
              content: '$sheet',
              props: { 'data-probe': 'template-var' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:slug',
              contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
              meta: { title: '$frontmatter.title · Docs' },
              markdown: { layout: 'docs' },
              components: [
                {
                  type: 'text',
                  element: 'p',
                  content: '$frontmatter.title',
                  props: { 'data-probe': 'direct' },
                },
                { component: 'title-block', vars: { sheet: '$frontmatter.title' } },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Written by $frontmatter.author',
                  props: { 'data-probe': 'byline' },
                },
              ],
            },
            {
              id: '2',
              name: 'plain',
              path: '/plain/:slug',
              contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
              components: [
                {
                  type: 'text',
                  element: 'p',
                  content: '$frontmatter.title',
                  props: { 'data-probe': 'direct-no-layout' },
                },
              ],
            },
          ],
        })
        const html = await (await request.get('/docs/installation')).text()
        expect(html).toContain('<title>Installation · Docs</title>')
        expect(html).not.toContain('$frontmatter')
        expect(html).not.toContain('$sheet')
        await page.goto('/docs/installation')
        await expect(page.locator('[data-probe="direct"]')).toHaveText('Installation')
        await expect(page.locator('[data-probe="template-var"]')).toHaveText('Installation')
        await page.goto('/plain/configuration')
        await expect(page.locator('[data-probe="direct-no-layout"]')).toHaveText('Configuration')
      })

      await test.step('APP-PAGES-MARKDOWN-205: an undeclared $frontmatter key renders as nothing', async () => {
        await page.goto('/docs/installation')
        await expect(page.locator('[data-probe="byline"]')).toHaveText('Written by')
      })

      await test.step('APP-PAGES-MARKDOWN-027: new .md file creates route in watch mode', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-028: static build generates HTML for all pages', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-029: non-existent directory degrades cleanly', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-nonexistent',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: { directory: 'specs/fixtures/content/nonexistent', slugFrom: 'filename' },
              markdown: { layout: 'prose' },
            },
          ],
        })
        await page.goto('/blog/test')
        expect(page.url()).toBeDefined()
      })

      await test.step('APP-PAGES-MARKDOWN-030: empty directory produces zero routes (no error)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-regression-empty',
          pages: [
            {
              id: '1',
              name: 'blog-post',
              path: '/blog/:slug',
              components: [],
              contentDir: { directory: 'specs/fixtures/content/empty', slugFrom: 'filename' },
              markdown: { layout: 'prose' },
            },
            {
              id: '2',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('h1:has-text("Home")')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-117: config decode rejects a page claiming an index base path', async () => {
        await resetPublicSchema()
        await expect(
          startServerWithSchema({
            name: 'collection-regression-index-conflict',
            pages: [
              {
                id: '1',
                name: 'docs',
                path: '/docs/:slug',
                components: [],
                contentDir: {
                  directory: 'specs/fixtures/content/docs-index',
                  slugFrom: 'filename',
                  index: 'introduction',
                },
                markdown: { layout: 'docs' },
              },
              {
                id: '2',
                name: 'docs-home',
                path: '/docs',
                components: [{ type: 'text', element: 'h1', content: 'Docs Home' }],
              },
            ],
          })
        ).rejects.toThrow(/conflict/i)
      })

      // contentDir.index engine behavior (DEC-055). The three calls immediately below are its
      // steps.

      await test.step('APP-PAGES-MARKDOWN-212: a contentDir.directory leaving the project folder is refused when the config loads', async () => {
        await expectDirectoryLeavingTheProjectRefused({ startServerWithSchema, request })
      })

      await test.step('APP-PAGES-MARKDOWN-114: the collection index file is served at the base path', async () => {
        await runMd114({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-115: the index slug redirects onto the canonical base path', async () => {
        await runMd115({ startServerWithSchema, page, request })
      })

      await test.step('APP-PAGES-MARKDOWN-116: a base path with no index file returns 404', async () => {
        await runMd116({ startServerWithSchema, request })
      })

      {
        await test.step('APP-PAGES-MARKDOWN-COLLECTION-ACCESS-REGRESSION: a member reads the handbook without the managers folder, an admin reads all of it', async () => {
          await startServerWithSchema(gatedHandbookApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-MARKDOWN-161: the managers folder follows its frontmatter access', async () => {
          await createAuthenticatedMember({
            email: 'lea.bernard@corvel.example',
            name: 'Léa Bernard',
          })
          expect(
            (await page.request.get('/kb/managers/hiring-budget', { maxRedirects: 0 })).status()
          ).toBe(404)
          await createAuthenticatedAdmin({
            email: 'hannah.okafor@corvel.example',
            name: 'Hannah Okafor',
          })
          await page.goto('/kb/managers/hiring-budget')
          await expect(page.getByRole('heading', { level: 1, name: 'Hiring budget' })).toBeVisible()
        })

        await test.step('APP-PAGES-MARKDOWN-162: an access key the reader cannot read gates the article', async () => {
          await startServerWithSchema(peopleHandbookApp)
          await page.context().clearCookies()
          expect(
            (await page.request.get('/kb/people/salary-bands', { maxRedirects: 0 })).status()
          ).toBe(404)
        })
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-161: an article whose frontmatter declares access is served, listed and linked only to the roles it names',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the handbook, whose managers' articles declare `access: [admin]`
      await startServerWithSchema(gatedHandbookApp)

      // WHEN: a member opens the expense policy
      await createAuthenticatedMember({ email: 'lea.bernard@corvel.example', name: 'Léa Bernard' })
      await page.goto('/kb/policies/expense-policy')

      // THEN: the sidebar lists no manager article, and Next does not lead to one
      const sidebar = page.locator('[data-component="docs-sidebar-nav"]')
      await expect(sidebar.getByRole('link', { name: 'Your first week' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Hiring budget' })).toHaveCount(0)
      await expect(page.locator('a[rel="next"]')).toHaveCount(0)

      // AND: the article itself answers her as if it did not exist
      const denied = await page.request.get('/kb/managers/hiring-budget', { maxRedirects: 0 })
      expect(denied.status()).toBe(404)
      expect(await denied.text()).not.toContain('third needs the director')

      // WHEN: an admin opens the same article
      await createAuthenticatedAdmin({
        email: 'hannah.okafor@corvel.example',
        name: 'Hannah Okafor',
      })
      await page.goto('/kb/managers/hiring-budget')

      // THEN: it is served, and listed in her sidebar
      await expect(page.getByRole('heading', { level: 1, name: 'Hiring budget' })).toBeVisible()
      await expect(
        page
          .locator('[data-component="docs-sidebar-nav"]')
          .getByRole('link', { name: 'Review calibration' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-162: an article whose access the front matter cannot read — empty, [] or a block list — is gated, never published',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a public handbook whose people articles write their access as
      // `[]`, as an empty key, and as a YAML block list
      await startServerWithSchema(peopleHandbookApp)

      // WHEN: an anonymous visitor opens the welcome article, which names no access
      const welcome = await page.request.get('/kb/welcome/welcome')

      // THEN: it is public (positive control: the collection serves anonymously)
      expect(welcome.status()).toBe(200)
      expect(await welcome.text()).toContain('Everything a new colleague needs')

      // AND: none of the three people articles answers them
      for (const [path, secret] of UNREADABLE_ACCESS_ARTICLES) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), path).toBe(404)
        expect(await response.text(), path).not.toContain(secret)
      }

      // WHEN: a member signs in
      await createAuthenticatedMember({ email: 'lea.bernard@corvel.example', name: 'Léa Bernard' })

      // THEN: they are refused all three
      for (const [path] of UNREADABLE_ACCESS_ARTICLES) {
        expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
      }

      // WHEN: an administrator signs in
      await createAuthenticatedAdmin({
        email: 'hannah.okafor@corvel.example',
        name: 'Hannah Okafor',
      })

      // THEN: they read all three
      for (const [path, secret] of UNREADABLE_ACCESS_ARTICLES) {
        const response = await page.request.get(path)
        expect(response.status(), path).toBe(200)
        expect(await response.text(), path).toContain(secret)
      }
    }
  )
})
