/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for rich GFM markdown rendering (markdown-it)
 *
 * Notes on test bodies:
 *   These specs target the CommonMark + GFM engine (US-PAGES-LAYOUT-MARKDOWN-PAGES-003):
 *   `markdown-it` drives `src/infrastructure/markdown/markdown-it-renderer.ts`, which produces
 *   `<table>`, `<ol>`, nested lists, `<blockquote>`, fenced `<pre><code>`, `<img>` and GFM
 *   autolinks.
 *
 *   The renderer drops every author raw HTML token at parse, and output still
 *   flows through the canonical `sanitizeRichTextHTML`
 *   (security rule S2) — APP-PAGES-MARKDOWN-047 asserts no live `<script>`
 *   survives, the US-001 guarantee.
 *
 *   All markdown is authored inline via `markdown.content` so the spec is
 *   self-contained (no fixture .md files required). APP-PAGES-MARKDOWN-181..183
 *   write theirs to a temporary content root instead, since their shapes are a `markdown.file` page
 *   and a content-directory article.
 *
 *   APP-PAGES-MARKDOWN-181..183: an HTML comment a generator leaves in a
 *   changelog (`<!-- generated:changes start -->`) leaves no text at all,
 *   wherever the markdown comes from, and any other raw HTML is dropped or
 *   sanitised, never printed with its angle brackets and never executable.
 */

/** A changelog a generator maintains between two HTML comment markers. */
const GENERATED_CHANGELOG = [
  '# Changelog',
  '',
  '<!-- generated:changes start -->',
  '- Kiln schedules export to calendar files',
  '- Glaze recipes keep their batch weights',
  '<!-- generated:changes end -->',
  '',
  'Older entries live in the archive. <!-- reviewed by the studio lead -->',
  '',
].join('\n')

/** Write `files` (relative path → content) under a fresh content root. */
const writeContentRoot = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-markdown-html-'))
  for (const [relativePath, content] of Object.entries(files)) {
    const target = join(root, relativePath)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content, 'utf-8')
  }
  return root
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-003: rich GFM markdown rendering', () => {
  test(
    'APP-PAGES-MARKDOWN-040: GFM tables render as semantic table markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page whose body contains a GFM pipe table
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'features',
            path: '/features',
            components: [],
            markdown: {
              content:
                '# Features\n\n' +
                '| Feature | Supported |\n' +
                '| ------- | --------- |\n' +
                '| Tables  | Yes       |\n' +
                '| Code    | Yes       |\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/features')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the pipe table becomes a real <table> with header + body rows
      const table = article.locator('table')
      await expect(table).toBeVisible()
      await expect(table.locator('thead th')).toHaveCount(2)
      await expect(table.locator('thead th').first()).toHaveText('Feature')
      await expect(table.locator('tbody tr')).toHaveCount(2)
      await expect(table.locator('tbody tr').first().locator('td').first()).toHaveText('Tables')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-041: ordered lists render as <ol> with correct item order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with an ordered list
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'steps',
            path: '/steps',
            components: [],
            markdown: {
              content: '# Steps\n\n1. Install the binary\n2. Author your config\n3. Run start\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/steps')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: an <ol> with three <li> in document order is produced
      const ol = article.locator('ol')
      await expect(ol).toBeVisible()
      await expect(ol.locator('> li')).toHaveCount(3)
      await expect(ol.locator('> li').first()).toHaveText('Install the binary')
      await expect(ol.locator('> li').nth(2)).toHaveText('Run start')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-042: nested lists render with nested list structure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a list that nests a sub-list
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'nested',
            path: '/nested',
            components: [],
            markdown: {
              content:
                '# Nested\n\n' +
                '- Top item\n' +
                '  - Child one\n' +
                '  - Child two\n' +
                '- Second top\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/nested')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the first top-level <li> contains a nested <ul> with two children
      const topList = article.locator('ul').first()
      await expect(topList.locator('> li')).toHaveCount(2)
      const nested = topList.locator('> li').first().locator('ul')
      await expect(nested).toBeVisible()
      await expect(nested.locator('> li')).toHaveCount(2)
      await expect(nested.locator('> li').first()).toHaveText('Child one')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-043: blockquotes render as <blockquote>',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a blockquote
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'quote',
            path: '/quote',
            components: [],
            markdown: {
              content: '# Quote\n\n> Digital sovereignty means you control your data.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/quote')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: a <blockquote> carries the quoted text
      const quote = article.locator('blockquote')
      await expect(quote).toBeVisible()
      await expect(quote).toContainText('Digital sovereignty means you control your data.')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-044: fenced code renders as <pre><code> preserving content verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a plain fenced code block (no language tag)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'code',
            path: '/code',
            components: [],
            markdown: {
              content: '# Code\n\n```\nconst answer = 40 + 2\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/code')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the fenced block becomes <pre><code> with the source preserved verbatim
      const pre = article.locator('pre code')
      await expect(pre).toBeVisible()
      await expect(pre).toContainText('const answer = 40 + 2')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-045: image syntax renders an <img> with alt and a scheme-allowed src',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with an image reference
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'image',
            path: '/image',
            components: [],
            markdown: {
              content: '# Image\n\n![Team photo](https://example.com/images/team.jpg)\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/image')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: an <img> with the alt text and the original https src is produced
      const img = article.locator('img')
      await expect(img).toHaveAttribute('alt', 'Team photo')
      await expect(img).toHaveAttribute('src', 'https://example.com/images/team.jpg')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-046: GFM autolinks render bare URLs as clickable anchors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a bare URL in body text (GFM autolink)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'autolink',
            path: '/autolink',
            components: [],
            markdown: {
              content: '# Links\n\nVisit https://sovrium.com/docs for the guide.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/autolink')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the bare URL becomes a clickable <a> pointing at the same URL
      const link = article.locator('a', { hasText: 'https://sovrium.com/docs' })
      await expect(link).toHaveAttribute('href', 'https://sovrium.com/docs')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-047: raw author HTML is stripped (no live script under the new engine)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page that smuggles raw HTML including a <script>
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'rawhtml',
            path: '/rawhtml',
            components: [],
            markdown: {
              content:
                '# Safe\n\nBody text.\n\n<div class="evil"><script>window.__pwned = 1</script></div>\n\nMore text.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/rawhtml')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: markdown-it (html:false) + the canonical sanitizer leave no live
      // <script> inside the article — the US-001 XSS guarantee holds under GFM.
      await expect(article.locator('script')).toHaveCount(0)
      const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
      expect(pwned).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-181: an HTML comment in a markdown.file page leaves no text in the rendered article',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a changelog page reading `content/changelog.md`, whose list a
      //        generator maintains between two HTML comment markers, plus an
      //        inline comment after the last paragraph
      const root = await writeContentRoot({ 'content/changelog.md': GENERATED_CHANGELOG })
      try {
        await startServerWithSchema(
          {
            name: 'atelier-changelog',
            pages: [
              {
                id: '1',
                name: 'changelog',
                path: '/changelog',
                components: [],
                markdown: { file: 'content/changelog.md', layout: 'prose' },
              },
            ],
          },
          { env: { SOVRIUM_CONTENT_DIR: root } }
        )

        // WHEN: the page renders
        const response = await page.goto('/changelog')
        const html = (await response?.text()) ?? ''
        const article = page.locator('[data-component="markdown"], article')

        // THEN: the content between the markers is rendered (positive control)
        await expect(
          article.getByRole('listitem').filter({ hasText: 'Kiln schedules export' })
        ).toBeVisible()
        await expect(article).toContainText('Older entries live in the archive.')

        // AND: neither comment leaves any text, escaped or not
        expect(html).not.toContain('generated:changes')
        expect(html).not.toContain('reviewed by the studio lead')
        expect(html).not.toContain('&lt;!--')
        await expect(article).not.toContainText('<!--')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-182: an HTML comment in a content-directory article is invisible in the article, its table of contents and the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose `kilns` article carries a comment inside
      //        a heading and a block comment between two paragraphs
      const root = await writeContentRoot({
        'content/handbook/glazes.md':
          '---\ntitle: Glazes\norder: 1\n---\n\n# Glazes\n\nCeladon, tenmoku and shino.\n',
        'content/handbook/kilns.md': [
          '---',
          'title: Kilns',
          'order: 2',
          '---',
          '',
          '# Kilns',
          '',
          'The atelier fires two gas kilns.',
          '',
          '## Loading <!-- photos pending -->',
          '',
          'Load the heaviest pots on the bottom shelf.',
          '',
          '<!-- TODO: add the cone chart -->',
          '',
          'Unload once the kiln reads under 100 degrees.',
          '',
        ].join('\n'),
      })
      try {
        await startServerWithSchema(
          {
            name: 'atelier-handbook',
            pages: [
              {
                id: '1',
                name: 'handbook',
                path: '/handbook/:slug',
                components: [],
                contentDir: {
                  directory: 'content/handbook',
                  slugFrom: 'filename',
                  sort: { field: 'order', direction: 'asc' },
                  nav: { enabled: true, labelFrom: 'title' },
                },
                markdown: { layout: 'docs' },
              },
            ],
          },
          { env: { SOVRIUM_CONTENT_DIR: root } }
        )

        // WHEN: the kilns article renders
        const response = await page.goto('/handbook/kilns')
        const html = (await response?.text()) ?? ''

        // THEN: the article and the sidebar render (positive controls)
        const article = page.locator('[data-component="markdown"], article')
        await expect(article).toContainText('Load the heaviest pots on the bottom shelf.')
        await expect(article).toContainText('Unload once the kiln reads under 100 degrees.')
        const nav = page.locator(
          '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
        )
        await expect(nav.getByRole('link', { name: 'Kilns', exact: true })).toBeVisible()

        // AND: neither comment reaches the page: not the article, not the
        //      table of contents listing "Loading", not the sidebar
        expect(html).not.toContain('photos pending')
        expect(html).not.toContain('add the cone chart')
        expect(html).not.toContain('&lt;!--')
        await expect(page.locator('body')).not.toContainText('<!--')
        // AND: the section heading reads "Loading", and nothing more
        await expect(article.getByRole('heading', { name: 'Loading', exact: true })).toBeVisible()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-183: raw HTML in a markdown page is dropped or sanitised, never printed with its angle brackets and never executable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page whose body carries an inline script, an image
      //        with an error handler and a comment, between two paragraphs
      await startServerWithSchema({
        name: 'atelier-notes',
        pages: [
          {
            id: '1',
            name: 'notes',
            path: '/notes',
            components: [],
            markdown: {
              content: [
                '# Studio notes',
                '',
                'Clay arrives on Tuesday.',
                '',
                '<script>window.__pwned = 1</script>',
                '',
                '<img src="missing.png" onerror="window.__pwned = 2">',
                '',
                '<!-- internal: supplier price list -->',
                '',
                'Glaze firing on Friday.',
                '',
              ].join('\n'),
              layout: 'prose',
            },
          },
        ],
      })
      const dialogs: string[] = []
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
      })

      // WHEN: the page renders
      const response = await page.goto('/notes')
      const html = (await response?.text()) ?? ''
      const article = page.locator('[data-component="markdown"], article')

      // THEN: the paragraphs around the raw HTML render (positive control)
      await expect(article).toContainText('Clay arrives on Tuesday.')
      await expect(article).toContainText('Glaze firing on Friday.')

      // AND: no raw HTML is printed as visible text with its angle brackets
      expect(html).not.toContain('&lt;script')
      expect(html).not.toContain('&lt;img')
      expect(html).not.toContain('&lt;!--')
      expect(html).not.toContain('supplier price list')
      await expect(article).not.toContainText('<script')
      await expect(article).not.toContainText('onerror')

      // AND: nothing executable reaches the article (the existing guarantee)
      await expect(article.locator('script')).toHaveCount(0)
      await expect(article.locator('[onerror]')).toHaveCount(0)
      const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
      expect(pwned).toBeUndefined()
      expect(dialogs).toEqual([])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-RICH-RENDERING-REGRESSION: GFM tables, lists, quotes, code, images, autolinks, and HTML stripping end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      // A single markdown document exercises every GFM block in one server so
      // the consolidated workflow mirrors how an author actually composes a
      // page. The public schema is reset between scenarios that need a
      // distinct server to avoid auth/session leakage across restarts.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      await resetPublicSchema()
      await startServerWithSchema({
        name: 'rich-markdown-rendering',
        pages: [
          {
            id: '1',
            name: 'reference',
            path: '/reference',
            components: [],
            markdown: {
              content:
                '# Reference\n\n' +
                '| Feature | Supported |\n| ------- | --------- |\n| Tables  | Yes       |\n| Code    | Yes       |\n\n' +
                '1. Install the binary\n2. Author your config\n3. Run start\n\n' +
                '- Top item\n  - Child one\n  - Child two\n- Second top\n\n' +
                '> Digital sovereignty means you control your data.\n\n' +
                '```\nconst answer = 40 + 2\n```\n\n' +
                '![Team photo](https://example.com/images/team.jpg)\n\n' +
                'Visit https://sovrium.com/docs for the guide.\n\n' +
                '<div class="evil"><script>window.__pwned = 1</script></div>\n',
              layout: 'prose',
            },
          },
        ],
      })
      await page.goto('/reference')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      await test.step('APP-PAGES-MARKDOWN-040: GFM table renders as semantic markup', async () => {
        const table = article.locator('table')
        await expect(table).toBeVisible()
        await expect(table.locator('thead th')).toHaveCount(2)
        await expect(table.locator('tbody tr')).toHaveCount(2)
      })

      await test.step('APP-PAGES-MARKDOWN-041: ordered list renders as <ol> in order', async () => {
        const ol = article.locator('ol')
        await expect(ol.locator('> li')).toHaveCount(3)
        await expect(ol.locator('> li').first()).toHaveText('Install the binary')
      })

      await test.step('APP-PAGES-MARKDOWN-042: nested list structure preserved', async () => {
        const nested = article.locator('ul').first().locator('> li').first().locator('ul')
        await expect(nested.locator('> li')).toHaveCount(2)
      })

      await test.step('APP-PAGES-MARKDOWN-043: blockquote rendered', async () => {
        await expect(article.locator('blockquote')).toContainText('Digital sovereignty')
      })

      await test.step('APP-PAGES-MARKDOWN-044: fenced code preserved verbatim', async () => {
        await expect(article.locator('pre code')).toContainText('const answer = 40 + 2')
      })

      await test.step('APP-PAGES-MARKDOWN-045: image renders with alt + scheme-allowed src', async () => {
        const img = article.locator('img')
        await expect(img).toHaveAttribute('alt', 'Team photo')
        await expect(img).toHaveAttribute('src', 'https://example.com/images/team.jpg')
      })

      await test.step('APP-PAGES-MARKDOWN-046: bare URL autolinks to an anchor', async () => {
        await expect(article.locator('a', { hasText: 'https://sovrium.com/docs' })).toHaveAttribute(
          'href',
          'https://sovrium.com/docs'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-047: raw author HTML stripped (no live script)', async () => {
        await expect(article.locator('script')).toHaveCount(0)
        const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
        expect(pwned).toBeUndefined()
      })

      // One reboot serves the three comment and raw-HTML criteria: a changelog
      // read from a file, a docs collection and an inline page, in one app.
      const root = await writeContentRoot({
        'content/changelog.md': GENERATED_CHANGELOG,
        'content/handbook/glazes.md':
          '---\ntitle: Glazes\norder: 1\n---\n\n# Glazes\n\nCeladon, tenmoku and shino.\n',
        'content/handbook/kilns.md': [
          '---',
          'title: Kilns',
          'order: 2',
          '---',
          '',
          '# Kilns',
          '',
          'The atelier fires two gas kilns.',
          '',
          '## Loading <!-- photos pending -->',
          '',
          'Load the heaviest pots on the bottom shelf.',
          '',
          '<!-- TODO: add the cone chart -->',
          '',
          'Unload once the kiln reads under 100 degrees.',
          '',
        ].join('\n'),
      })
      try {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'atelier-comments',
            pages: [
              {
                id: '1',
                name: 'changelog',
                path: '/changelog',
                components: [],
                markdown: { file: 'content/changelog.md', layout: 'prose' },
              },
              {
                id: '2',
                name: 'handbook',
                path: '/handbook/:slug',
                components: [],
                contentDir: {
                  directory: 'content/handbook',
                  slugFrom: 'filename',
                  sort: { field: 'order', direction: 'asc' },
                  nav: { enabled: true, labelFrom: 'title' },
                },
                markdown: { layout: 'docs' },
              },
              {
                id: '3',
                name: 'notes',
                path: '/notes',
                components: [],
                markdown: {
                  content: [
                    '# Studio notes',
                    '',
                    'Clay arrives on Tuesday.',
                    '',
                    '<script>window.__pwned = 1</script>',
                    '',
                    '<img src="missing.png" onerror="window.__pwned = 2">',
                    '',
                    '<!-- internal: supplier price list -->',
                    '',
                    'Glaze firing on Friday.',
                    '',
                  ].join('\n'),
                  layout: 'prose',
                },
              },
            ],
          },
          { env: { SOVRIUM_CONTENT_DIR: root } }
        )
        const markdownArticle = page.locator('[data-component="markdown"], article')

        await test.step('APP-PAGES-MARKDOWN-181: an HTML comment in a markdown.file page leaves no text in the rendered article', async () => {
          const html = (await (await page.goto('/changelog'))?.text()) ?? ''
          await expect(
            markdownArticle.getByRole('listitem').filter({ hasText: 'Kiln schedules export' })
          ).toBeVisible()
          await expect(markdownArticle).toContainText('Older entries live in the archive.')
          expect(html).not.toContain('generated:changes')
          expect(html).not.toContain('reviewed by the studio lead')
          expect(html).not.toContain('&lt;!--')
          await expect(markdownArticle).not.toContainText('<!--')
        })

        await test.step('APP-PAGES-MARKDOWN-182: an HTML comment in a content-directory article is invisible in the article, its table of contents and the sidebar', async () => {
          const html = (await (await page.goto('/handbook/kilns'))?.text()) ?? ''
          await expect(markdownArticle).toContainText('Load the heaviest pots on the bottom shelf.')
          await expect(markdownArticle).toContainText(
            'Unload once the kiln reads under 100 degrees.'
          )
          const nav = page.locator(
            '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
          )
          await expect(nav.getByRole('link', { name: 'Kilns', exact: true })).toBeVisible()
          expect(html).not.toContain('photos pending')
          expect(html).not.toContain('add the cone chart')
          expect(html).not.toContain('&lt;!--')
          await expect(page.locator('body')).not.toContainText('<!--')
          await expect(
            markdownArticle.getByRole('heading', { name: 'Loading', exact: true })
          ).toBeVisible()
        })

        await test.step('APP-PAGES-MARKDOWN-183: raw HTML in a markdown page is dropped or sanitised, never printed with its angle brackets and never executable', async () => {
          const dialogs: string[] = []
          const onDialog = (dialog: { message: () => string; dismiss: () => Promise<void> }) => {
            dialogs.push(dialog.message())
            void dialog.dismiss()
          }
          page.on('dialog', onDialog)
          const html = (await (await page.goto('/notes'))?.text()) ?? ''
          await expect(markdownArticle).toContainText('Clay arrives on Tuesday.')
          await expect(markdownArticle).toContainText('Glaze firing on Friday.')
          expect(html).not.toContain('&lt;script')
          expect(html).not.toContain('&lt;img')
          expect(html).not.toContain('&lt;!--')
          expect(html).not.toContain('supplier price list')
          await expect(markdownArticle).not.toContainText('<script')
          await expect(markdownArticle).not.toContainText('onerror')
          await expect(markdownArticle.locator('script')).toHaveCount(0)
          await expect(markdownArticle.locator('[onerror]')).toHaveCount(0)
          const pwned = await page.evaluate(
            () => (window as unknown as { __pwned?: number }).__pwned
          )
          expect(pwned).toBeUndefined()
          expect(dialogs).toEqual([])
          page.off('dialog', onDialog)
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )
})
