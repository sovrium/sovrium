/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Rich Text Field
 *
 * Source: src/domain/models/app/table/field-types/rich-text-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * APP-TABLES-FIELD-TYPES-RICH-TEXT-008, -009 — a studio's journal, whose
 * articles are written by its members and drawn as a feed (DEC-1530). The
 * rows are written in SQL, as a value stored before the record profile, or
 * seeded, or kept from a column changed to rich text, would be.
 */
const journalApp = {
  name: 'studio-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'body', type: 'rich-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'journal',
      path: '/journal',
      meta: { lang: 'en-GB', title: 'Journal', description: 'The studio journal' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'journal' },
          dataSource: { table: 'articles', sort: [{ field: 'title', direction: 'asc' as const }] },
          listDisplay: { itemTemplate: { title: '$record.title', body: '$record.body' } },
        },
      ],
    },
  ],
}

const SUPPLIER_LINKS =
  '<p>See <a href="https://supplier.example/terms" target="_top">the terms</a>, <a href="https://supplier.example/prices">the prices</a> and <a href="https://supplier.example/faq" target="_blank" rel="opener">the questions</a>.</p>'

const PAGE_CLASSES =
  '<h2 id="main-content" class="sr-only">Opening hours</h2><p class="fixed inset-0 z-50" data-note="hours">Open <strong>Monday to Friday</strong>, 9:00 to 18:00.</p>'

/** What the rich-text editor writes for a short note: a link, a bold word, a list. */
const EDITOR_NOTE =
  '<p>Read <strong>the brief</strong> on <a target="_blank" rel="noopener noreferrer nofollow" href="https://studio.example/brief">the studio site</a>.</p><ul><li><p>Sketches by Friday</p></li></ul>'

/** The `a` elements of an HTML string, as the browser parses them. */
const linksOf = (page: Page, html: string) =>
  page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    return Array.from(doc.querySelectorAll('a')).map((a) => ({
      text: a.textContent ?? '',
      href: a.getAttribute('href'),
      rel: a.getAttribute('rel'),
      target: a.getAttribute('target'),
    }))
  }, html)

/** One article's body as the records API serves it. */
const servedBody = async (page: Page, id: number): Promise<string> => {
  const response = await page.request.get(`/api/tables/articles/records/${id}`)
  expect(response.status(), await response.text()).toBe(200)
  const record = (await response.json()) as { fields: Record<string, unknown> }
  return String(record.fields['body'])
}

test.describe('US-TABLES-FIELD-TYPES-TEXT-RICH-TEXT: Rich Text Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-001: should create PostgreSQL TEXT column for markdown/rich text storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [{ id: 1, name: 'content', type: 'rich-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='posts' AND column_name='content'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('content')
      // THEN: assertion
      expect(columnInfo.data_type).toBe('text')

      // WHEN: querying the database
      const markdownText = await executeQuery(
        "INSERT INTO posts (content) VALUES ('# Heading\n\n**Bold** and *italic* text') RETURNING content"
      )
      // THEN: assertion
      expect(markdownText.content).toBe('# Heading\n\n**Bold** and *italic* text')

      // WHEN: querying the database
      const longText = await executeQuery(
        "INSERT INTO posts (content) VALUES (REPEAT('Lorem ipsum ', 1000)) RETURNING LENGTH(content) as len"
      )
      // THEN: assertion
      expect(Number(longText.len)).toBe(12_000)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-002: should enforce maximum length via CHECK constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'articles',
            fields: [{ id: 1, name: 'summary', type: 'rich-text', maxLength: 500 }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying the database
      const withinLimit = await executeQuery(
        "INSERT INTO articles (summary) VALUES (REPEAT('a', 500)) RETURNING LENGTH(summary) as len"
      )
      // THEN: assertion
      expect(Number(withinLimit.len)).toBe(500)

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO articles (summary) VALUES (REPEAT('a', 501))")
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-003: should support full-text search with GIN index',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'pages',
            fields: [{ id: 1, name: 'body', type: 'rich-text', fullTextSearch: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying the database
      const indexInfo = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'idx_pages_body_fulltext'"
      )
      // THEN: assertion
      expect(indexInfo.indexname).toBe('idx_pages_body_fulltext')
      // THEN: assertion
      expect(indexInfo.tablename).toBe('pages')

      // WHEN: querying the database
      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_pages_body_fulltext'"
      )
      // THEN: assertion
      expect(indexDef.indexdef).toBe(
        "CREATE INDEX idx_pages_body_fulltext ON public.pages USING gin (to_tsvector('english'::regconfig, body))"
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-004: should enable full-text search with to_tsvector and to_tsquery',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'comments',
            fields: [{ id: 1, name: 'message', type: 'rich-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        "INSERT INTO comments (message) VALUES ('This is a great product!'), ('I love the design and features'), ('Not happy with the service')"
      )

      // WHEN: querying the database
      const productSearch = await executeQuery(
        "SELECT COUNT(*) as count FROM comments WHERE to_tsvector('english', message) @@ to_tsquery('english', 'product')"
      )
      // THEN: assertion
      expect(productSearch.count).toBe('1')

      // WHEN: querying the database
      const orSearch = await executeQuery(
        "SELECT COUNT(*) as count FROM comments WHERE to_tsvector('english', message) @@ to_tsquery('english', 'design | service')"
      )
      // THEN: assertion
      expect(orSearch.count).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-005: should enforce NOT NULL and UNIQUE constraints',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'documents',
            fields: [{ id: 1, name: 'slug', type: 'rich-text', required: true, unique: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery("INSERT INTO documents (slug) VALUES ('my-first-document')")

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='documents' AND column_name='slug'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // WHEN: querying the database
      const uniqueCount = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='documents' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%slug%'"
      )
      // THEN: assertion
      expect(uniqueCount.count).toBe('1')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO documents (slug) VALUES ('my-first-document')")
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-006: should support configurable toolbar array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with rich-text field using toolbar configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              {
                id: 1,
                name: 'body',
                type: 'rich-text',
                toolbar: [
                  'bold',
                  'italic',
                  'link',
                  'heading',
                  'list',
                  'image',
                  'code-block',
                  'table',
                ],
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying column info
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='articles' AND column_name='body'"
      )
      // THEN: TEXT column is created (toolbar is a UI-only prop)
      expect(columnInfo.column_name).toBe('body')
      expect(columnInfo.data_type).toBe('text')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-007: should support placeholder text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with rich-text field using placeholder
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              {
                id: 1,
                name: 'content',
                type: 'rich-text',
                placeholder: 'Start writing your note...',
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: querying column info
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='notes' AND column_name='content'"
      )
      // THEN: TEXT column is created (placeholder is a UI-only prop)
      expect(columnInfo.column_name).toBe('content')
      expect(columnInfo.data_type).toBe('text')
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-RICH-TEXT-008: a link in a record's rich text opens without giving the opened page a handle on this one, whatever the writer stored",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an article stored with a link opening in the top frame, a plain
      // link, and a link opening a new tab with an opener relation
      await startServerWithSchema(journalApp)
      await executeQuery(
        `INSERT INTO articles (id, title, body) VALUES (101, 'Supplier notes', '${SUPPLIER_LINKS}')`
      )
      await createAuthenticatedMember({ email: 'iris@studio.example' })

      // WHEN: Iris reads the article through the records API
      const links = await linksOf(page, await servedBody(page, 101))

      // THEN (control): the three links are served with their text and addresses
      expect(links.map((link) => [link.text, link.href])).toEqual([
        ['the terms', 'https://supplier.example/terms'],
        ['the prices', 'https://supplier.example/prices'],
        ['the questions', 'https://supplier.example/faq'],
      ])

      // AND: every link carries the relation the editor writes, whatever was stored
      expect(links.map((link) => link.rel)).toEqual([
        'noopener noreferrer nofollow',
        'noopener noreferrer nofollow',
        'noopener noreferrer nofollow',
      ])

      // AND: a target is kept only as a new tab; any other target is dropped
      expect(links.map((link) => link.target)).toEqual([null, null, '_blank'])

      // WHEN: she opens the journal, which draws the article as a row's body
      await page.goto('/journal')
      const body = page
        .getByTestId('journal')
        .locator('[data-list-item]')
        .filter({ hasText: 'Supplier notes' })
        .locator('[data-list-body]')
      await expect(body.getByRole('link', { name: 'the prices' })).toBeVisible()

      // THEN: the drawn links carry the same attributes
      const drawn = await body
        .locator('a')
        .evaluateAll((anchors) =>
          anchors.map((a) => [a.getAttribute('rel'), a.getAttribute('target')])
        )
      expect(drawn).toEqual([
        ['noopener noreferrer nofollow', null],
        ['noopener noreferrer nofollow', null],
        ['noopener noreferrer nofollow', '_blank'],
      ])
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-RICH-TEXT-009: a record's rich text keeps its own formatting and none of the page's layout classes or ids, and what the editor writes is served unchanged",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an article stored with a page id, page layout classes and a data attribute
      await startServerWithSchema(journalApp)
      await executeQuery(
        `INSERT INTO articles (id, title, body) VALUES (101, 'Opening hours', '${PAGE_CLASSES}')`
      )
      await createAuthenticatedMember({ email: 'iris@studio.example' })

      // WHEN: Iris reads it through the records API
      const served = await servedBody(page, 101)

      // THEN: the text and its own formatting are served
      expect(served).toContain('Opening hours</h2>')
      expect(served).toContain('<strong>Monday to Friday</strong>')

      // AND: no class, no id and no data attribute is served
      expect(served).not.toMatch(/\sclass=/)
      expect(served).not.toMatch(/\sid=/)
      expect(served).not.toContain('data-note')

      // WHEN: she opens the journal
      await page.goto('/journal')
      const body = page
        .getByTestId('journal')
        .locator('[data-list-item]')
        .filter({ hasText: 'Opening hours' })
        .locator('[data-list-body]')
      await expect(body.locator('strong')).toHaveText('Monday to Friday')

      // THEN: nothing inside the drawn body carries a class or an id, and the
      // page's own id is not taken by it
      await expect(body.locator('[class]')).toHaveCount(0)
      await expect(body.locator('[id]')).toHaveCount(0)
      await expect(body.locator('#main-content')).toHaveCount(0)

      // WHEN: she writes a note as the editor writes it
      const created = await page.request.post('/api/tables/articles/records', {
        data: { title: 'Brief', body: EDITOR_NOTE },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { id: string }

      // THEN: it is served back byte for byte
      expect(await servedBody(page, Number(id))).toBe(EDITOR_NOTE)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RICH-TEXT-REGRESSION: user can complete full rich-text-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // Setup: Start server with rich-text fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'content', type: 'rich-text' },
              { id: 2, name: 'summary', type: 'rich-text', maxLength: 500 },
              { id: 3, name: 'body', type: 'rich-text', fullTextSearch: true },
              { id: 4, name: 'message', type: 'rich-text' },
              { id: 5, name: 'slug', type: 'rich-text', required: true, unique: true },
              {
                id: 6,
                name: 'article',
                type: 'rich-text',
                toolbar: ['bold', 'italic', 'link', 'heading'],
                placeholder: 'Write here...',
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-001: Creates PostgreSQL TEXT column for markdown/rich text', async () => {
        // WHEN: querying column info for rich-text field
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='data' AND column_name='content'"
        )
        // THEN: TEXT column is created
        expect(columnInfo.column_name).toBe('content')
        expect(columnInfo.data_type).toBe('text')

        // WHEN: inserting markdown text
        const markdownText = await executeQuery(
          "INSERT INTO data (content, slug) VALUES ('# Heading\n\n**Bold** and *italic* text', 'doc-1') RETURNING content"
        )
        // THEN: markdown text is stored correctly
        expect(markdownText.content).toBe('# Heading\n\n**Bold** and *italic* text')

        // WHEN: inserting long text
        const longText = await executeQuery(
          "INSERT INTO data (content, slug) VALUES (REPEAT('Lorem ipsum ', 1000), 'doc-2') RETURNING LENGTH(content) as len"
        )
        // THEN: long text is stored correctly
        expect(Number(longText.len)).toBe(12_000)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-002: Enforces maximum length via CHECK constraint', async () => {
        // WHEN: inserting text within limit
        const withinLimit = await executeQuery(
          "INSERT INTO data (summary, slug) VALUES (REPEAT('a', 500), 'doc-3') RETURNING LENGTH(summary) as len"
        )
        // THEN: text within limit is stored
        expect(Number(withinLimit.len)).toBe(500)

        // WHEN: attempting to insert text exceeding limit
        // THEN: CHECK constraint rejects insertion
        await expect(
          executeQuery("INSERT INTO data (summary, slug) VALUES (REPEAT('a', 501), 'doc-4')")
        ).rejects.toThrow(/violates check constraint/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-003: Supports full-text search with GIN index', async () => {
        // WHEN: checking for GIN index on full-text search field
        const indexInfo = await executeQuery(
          "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'idx_data_body_fulltext'"
        )
        // THEN: GIN index exists
        expect(indexInfo.indexname).toBe('idx_data_body_fulltext')
        expect(indexInfo.tablename).toBe('data')

        // WHEN: querying index definition
        const indexDef = await executeQuery(
          "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_data_body_fulltext'"
        )
        // THEN: index uses GIN with tsvector
        expect(indexDef.indexdef).toBe(
          "CREATE INDEX idx_data_body_fulltext ON public.data USING gin (to_tsvector('english'::regconfig, body))"
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-004: Enables full-text search with to_tsvector and to_tsquery', async () => {
        // WHEN: inserting messages for search
        await executeQuery(
          "INSERT INTO data (message, slug) VALUES ('This is a great product!', 'doc-5'), ('I love the design and features', 'doc-6'), ('Not happy with the service', 'doc-7')"
        )

        // WHEN: searching for 'product'
        const productSearch = await executeQuery(
          "SELECT COUNT(*) as count FROM data WHERE to_tsvector('english', message) @@ to_tsquery('english', 'product')"
        )
        // THEN: one match found
        expect(productSearch.count).toBe('1')

        // WHEN: searching with OR operator
        const orSearch = await executeQuery(
          "SELECT COUNT(*) as count FROM data WHERE to_tsvector('english', message) @@ to_tsquery('english', 'design | service')"
        )
        // THEN: two matches found
        expect(orSearch.count).toBe('2')
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-005: Enforces NOT NULL and UNIQUE constraints', async () => {
        // WHEN: checking NOT NULL constraint
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='slug'"
        )
        // THEN: column has NOT NULL constraint
        expect(notNullCheck.is_nullable).toBe('NO')

        // WHEN: checking UNIQUE constraint
        const uniqueCount = await executeQuery(
          "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='data' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%slug%'"
        )
        // THEN: UNIQUE constraint exists
        expect(uniqueCount.count).toBe('1')

        // WHEN: attempting to insert duplicate slug
        // THEN: UNIQUE constraint rejects insertion
        await expect(executeQuery("INSERT INTO data (slug) VALUES ('doc-1')")).rejects.toThrow(
          /duplicate key value violates unique constraint/
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-006: Supports configurable toolbar array', async () => {
        // WHEN: checking that article field with toolbar was accepted
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='data' AND column_name='article'"
        )
        // THEN: TEXT column exists (toolbar is UI-only)
        expect(columnInfo.column_name).toBe('article')
        expect(columnInfo.data_type).toBe('text')
      })

      await test.step('APP-TABLES-FIELD-TYPES-RICH-TEXT-007: Supports placeholder text', async () => {
        // WHEN: inserting content into field with placeholder configured
        const result = await executeQuery(
          "INSERT INTO data (article, slug) VALUES ('<p>Hello world</p>', 'doc-8') RETURNING article"
        )
        // THEN: content is stored as HTML text
        expect(result.article).toBe('<p>Hello world</p>')
      })

      // The studio journal: a member's articles, drawn as a feed.
      await startServerWithSchema(journalApp, { freshDatabase: true })
      await executeQuery(
        `INSERT INTO articles (id, title, body) VALUES (101, 'Supplier notes', '${SUPPLIER_LINKS}'), (102, 'Opening hours', '${PAGE_CLASSES}')`
      )
      await createAuthenticatedMember({ email: 'iris@studio.example' })

      await test.step("APP-TABLES-FIELD-TYPES-RICH-TEXT-008: a link in a record's rich text is served and drawn with the editor's relation and only a _blank target", async () => {
        // WHEN: Iris reads the article through the records API
        const links = await linksOf(page, await servedBody(page, 101))
        // THEN: every link carries the relation the editor writes, and only a new tab keeps its target
        expect(links.map((link) => [link.href, link.rel, link.target])).toEqual([
          ['https://supplier.example/terms', 'noopener noreferrer nofollow', null],
          ['https://supplier.example/prices', 'noopener noreferrer nofollow', null],
          ['https://supplier.example/faq', 'noopener noreferrer nofollow', '_blank'],
        ])

        // WHEN: she opens the journal, which draws the article as a row's body
        await page.goto('/journal')
        const body = page
          .getByTestId('journal')
          .locator('[data-list-item]')
          .filter({ hasText: 'Supplier notes' })
          .locator('[data-list-body]')
        await expect(body.getByRole('link', { name: 'the prices' })).toBeVisible()
        // THEN: the drawn links carry the same attributes
        const drawn = await body
          .locator('a')
          .evaluateAll((anchors) =>
            anchors.map((a) => [a.getAttribute('rel'), a.getAttribute('target')])
          )
        expect(drawn).toEqual([
          ['noopener noreferrer nofollow', null],
          ['noopener noreferrer nofollow', null],
          ['noopener noreferrer nofollow', '_blank'],
        ])
      })

      await test.step("APP-TABLES-FIELD-TYPES-RICH-TEXT-009: a record's rich text keeps its formatting and no class or id, and the editor's note is served byte for byte", async () => {
        // WHEN: Iris reads the opening hours through the records API
        const served = await servedBody(page, 102)
        // THEN: its own formatting is served, and no class, id or data attribute
        expect(served).toContain('<strong>Monday to Friday</strong>')
        expect(served).not.toMatch(/\sclass=/)
        expect(served).not.toMatch(/\sid=/)
        expect(served).not.toContain('data-note')

        // WHEN: the journal draws it
        const body = page
          .getByTestId('journal')
          .locator('[data-list-item]')
          .filter({ hasText: 'Opening hours' })
          .locator('[data-list-body]')
        await expect(body.locator('strong')).toHaveText('Monday to Friday')
        // THEN: nothing inside the drawn body carries a class or an id
        await expect(body.locator('[class]')).toHaveCount(0)
        await expect(body.locator('[id]')).toHaveCount(0)

        // WHEN: she writes a note as the editor writes it
        const created = await page.request.post('/api/tables/articles/records', {
          data: { title: 'Brief', body: EDITOR_NOTE },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { id: string }
        // THEN: it is served back byte for byte
        expect(await servedBody(page, Number(id))).toBe(EDITOR_NOTE)
      })
    }
  )
})
