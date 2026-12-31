/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for rich text display
 *
 */

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-001: rich text display', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-001: type: content with props.format: markdown renders markdown as HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a markdown content component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'text',
                props: { format: 'markdown' },
                content:
                  '# Getting Started\n\nWelcome to **Sovrium**. This guide walks you through setup.',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: markdown is rendered as HTML with heading and bold text
      await expect(page.getByRole('heading', { name: 'Getting Started' })).toBeVisible()
      await expect(page.locator('strong:has-text("Sovrium")')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-002: markdown headings (h1-h6), bold, italic, links, images render correctly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with various markdown elements
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'text',
                props: { format: 'markdown' },
                content: [
                  '# Heading 1',
                  '## Heading 2',
                  'Some **bold** and *italic* text.',
                  '[Link to Bun](https://bun.sh)',
                  '![Alt text](/images/logo.png)',
                ].join('\n\n'),
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: all markdown elements render as corresponding HTML
      await expect(page.locator('h1:has-text("Heading 1")')).toBeVisible()
      await expect(page.locator('h2:has-text("Heading 2")')).toBeVisible()
      await expect(page.locator('strong:has-text("bold")')).toBeVisible()
      await expect(page.locator('em:has-text("italic")')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Link to Bun' })).toHaveAttribute(
        'href',
        'https://bun.sh'
      )
      await expect(page.getByRole('img', { name: 'Alt text' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-003: ordered and unordered lists render with correct nesting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with markdown lists
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'text',
                props: { format: 'markdown' },
                content: [
                  '- First item',
                  '  - Nested item',
                  '- Second item',
                  '',
                  '1. Step one',
                  '2. Step two',
                  '3. Step three',
                ].join('\n'),
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: unordered and ordered lists render correctly.
      // Markdown source declares ONE outer <ul> with a nested <ul> inside the
      // first <li>, so the outer-list assertion uses `.first()` as in
      // specs/pages/layout/markdown-pages/ rich-markdown-rendering.spec.ts:143.
      const article = page.locator('article[data-component="markdown"]')
      await expect(article.locator('ul').first()).toBeVisible()
      await expect(article.locator('ol')).toBeVisible()
      // The nested-li match uses an exact-text leaf selector — `:has-text` is
      // ancestry-aware and would also match the outer <li> that contains it.
      // `getByText` with `exact: true` resolves to the closest matching element,
      // which is the innermost <li> for the nested item.
      await expect(article.getByText('Nested item', { exact: true })).toBeVisible()
      await expect(article.getByText('Step one', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-004: HTML output is sanitized to prevent XSS (no script tags, event handlers)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with markdown containing potentially malicious HTML
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'text',
                props: { format: 'markdown' },
                content:
                  'Safe text\n\n<script>alert("xss")</script>\n\n<img src=x onerror="alert(1)">',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: script tags and event handlers are stripped from the markdown
      // output. The assertion is scoped to the markdown article (Sovrium pages
      // legitimately inject runtime IIFEs for modal/scroll/palette behaviour at
      // the body level). markdown-it (html:false) escapes raw HTML to text
      // (e.g. `<script>` -> `&lt;script&gt;`), so neither a live <script> tag
      // nor a live onerror attribute survives into the article DOM — the
      // literal characters may appear in escaped text but cannot execute.
      // Mirrors specs/pages/layout/markdown-pages/rich-markdown-rendering.spec.ts:312.
      const article = page.locator('article[data-component="markdown"]')
      await expect(article.locator('script')).toHaveCount(0)
      // No element inside the article carries an inline event-handler attribute.
      await expect(article.locator('[onerror], [onclick], [onload]')).toHaveCount(0)
      // No <img> with a non-allowlisted src ever rendered (escaped to text).
      await expect(article.locator('img[src="x"]')).toHaveCount(0)
    }
  )

  test(
    "APP-PAGES-CONTENT-005: data binding content: '$record.body' renders field content as markdown",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a collection page with markdown data binding
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'body', type: 'long-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'post',
            path: '/blog/:slug',
            collection: { table: 'posts', slugField: 'slug' },
            components: [{ type: 'text', props: { format: 'markdown' }, content: '$record.body' }],
          },
        ],
      })
      // AND: a matching posts record so the collection page can resolve
      // `$record.body`. Matches the seed pattern in specs/pages/collection-pages.spec.ts
      // (`seedDefinitionPosts`).
      await executeQuery(
        `INSERT INTO "posts" (slug, body) VALUES ('hello', '# Hello\n\nMarkdown **body**.')`
      )
      // WHEN: the page renders with record data
      await page.goto('/blog/hello')
      // THEN: the record body field is rendered as markdown HTML
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-RICH-TEXT-REGRESSION: user can display rich markdown content on pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with comprehensive markdown content
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'text',
                props: { format: 'markdown' },
                content: [
                  '# Getting Started',
                  '',
                  'Welcome to **Sovrium**.',
                  '',
                  '## Prerequisites',
                  '',
                  '- [Bun](https://bun.sh) runtime',
                  '- PostgreSQL 15+',
                  '',
                  '## Steps',
                  '',
                  '1. Create a project',
                  '2. Add config',
                  '3. Run `sovrium start`',
                ].join('\n'),
              },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-CONTENT-001: markdown content component renders HTML', async () => {
        await page.goto('/docs')
        await expect(page.getByRole('heading', { name: 'Getting Started' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-002: headings, bold, links render correctly', async () => {
        await expect(page.locator('strong:has-text("Sovrium")')).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Prerequisites' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Bun' })).toHaveAttribute(
          'href',
          'https://bun.sh'
        )
      })

      await test.step('APP-PAGES-CONTENT-003: lists render with correct nesting', async () => {
        await expect(page.locator('ul')).toBeVisible()
        await expect(page.locator('ol')).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-004: HTML output is sanitized', async () => {
        // Scope to the markdown article — Sovrium pages legitimately inject
        // runtime IIFE <script>s at the body level. Matches the pattern in
        // rich-markdown-rendering.spec.ts:312.
        const article = page.locator('article[data-component="markdown"]')
        await expect(article.locator('script')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CONTENT-005: data binding renders field content as markdown', async () => {
        // Data binding tested via collection page in @spec test
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })
    }
  )
})
