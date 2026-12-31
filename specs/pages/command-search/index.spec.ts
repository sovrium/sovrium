/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the Command Palette Search API (GET /api/command-search)
 *
 * User Story: US-PAGES-COMMAND-SEARCH-INDEX-001
 * Source: src/application/use-cases/search/command-search.ts (SearchCommandPalette, searchPages)
 *
 * Baseline: declared static pages match by title, and dynamic `:param` template pages are excluded
 * (`searchPages`).
 *
 * Content directories: a `contentDir` page is declared as a single `:param` template (which
 * `searchPages` skips), so the generated markdown routes (e.g. /en/introduction) are indexed on
 * their own. Tests 003/004 lock that contract.
 *
 * Literal text: a query's `%`, `_` and `\` are the characters the reader typed, never LIKE syntax —
 * see the block comment above test 005.
 *
 * Single column: a table whose only searchable column is one text field is searchable on both
 * engines — see test 006.
 *
 */

// ==========================================================================
// A translatable field is searched in every language, labelled in one
//
// A translatable text field stores one value per declared language in one
// column, as a map (`{"en":"Linen apron","fr":"Tablier en lin"}`). The
// palette must find a record by a word of ANY of those values — never by a
// language code, which is not a word of the content — and must label it with
// the default-language value, never with the raw map.
// ==========================================================================
const TRANSLATABLE_APP = {
  name: 'command-search-translatable',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, translatable: true },
        { id: 2, name: 'sku', type: 'single-line-text' as const, required: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

const TRANSLATABLE_ROWS = `INSERT INTO products (name, sku) VALUES
  ('{"fr":"Tablier en lin","en":"Linen apron"}', 'LIN-002'),
  ('{"fr":"Chemise en lin","en":"Linen shirt"}', 'LIN-001')`

/** The record labels the palette returns for `query`, sorted. */
const recordLabelsFor = async (
  request: APIRequestContext,
  query: string
): Promise<readonly string[]> => {
  const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
  expect(response.status()).toBe(200)
  const results = (await response.json()) as ReadonlyArray<{ entityType: string; label: string }>
  return results
    .filter((r) => r.entityType === 'record')
    .map((r) => r.label)
    .sort()
}

/** APP-PAGES-COMMAND-SEARCH-021 */
const expectTranslatableSearchedInEveryLanguage = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: the palette searches a word of the French name
  // THEN: the apron is found, labelled with its English name
  expect(await recordLabelsFor(request, 'Tablier')).toEqual(['Linen apron'])

  // WHEN: it searches a word of the English name
  // THEN: the shirt is found the same way
  expect(await recordLabelsFor(request, 'shirt')).toEqual(['Linen shirt'])

  // WHEN: it searches a word both languages hold
  // THEN: both are found, and no label is a raw map
  expect(await recordLabelsFor(request, 'lin')).toEqual(['Linen apron', 'Linen shirt'])

  // WHEN: it searches a language code
  // THEN: nothing is found — a code is not a word of the content
  expect(await recordLabelsFor(request, '"fr"')).toEqual([])
}

test.describe('US-PAGES-COMMAND-SEARCH-INDEX-001: command palette search indexing', () => {
  test(
    'APP-PAGES-COMMAND-SEARCH-001: a declared static page is matched by its meta.title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with a static "Pricing Plans" page
      await startServerWithSchema({
        name: 'command-search-pages',
        pages: [
          {
            id: '1',
            name: 'pricing',
            path: '/pricing',
            meta: { title: 'Pricing Plans' },
            components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
          },
        ],
      })

      // WHEN: the palette searches for "pricing"
      const response = await request.get('/api/command-search?q=pricing')
      const results = (await response.json()) as ReadonlyArray<{
        entityType: string
        label: string
        detailPath?: string
      }>

      // THEN: the static page is returned as a page result by its title
      expect(response.status()).toBe(200)
      const page = results.find((r) => r.entityType === 'page')
      expect(page?.label).toBe('Pricing Plans')
      expect(page?.detailPath).toBe('/pricing')
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-002: a page with a dynamic :param segment is excluded from page matches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with a record-detail template page (/blog/:slug)
      await startServerWithSchema({
        name: 'command-search-param',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'blog-post',
            path: '/blog/:slug',
            meta: { title: 'Blog Post' },
            collection: { table: 'posts', slugField: 'slug' },
            components: [{ type: 'text', element: 'h1', content: '$record.title' }],
          },
        ],
      })

      // WHEN: the palette searches for the template's title
      const response = await request.get('/api/command-search?q=blog')
      const results = (await response.json()) as ReadonlyArray<{
        entityType: string
        detailPath?: string
      }>

      // THEN: no page result offers the un-resolvable :param template path
      expect(response.status()).toBe(200)
      const paramPage = results.find(
        (r) => r.entityType === 'page' && (r.detailPath ?? '').includes(':')
      )
      expect(paramPage).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-003: a content-directory markdown page is indexed by its frontmatter title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a contentDir page that generates one route per markdown file,
      // each with a frontmatter `title`
      await startServerWithSchema({
        name: 'command-search-content-dir',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the palette searches for a word in a markdown file's frontmatter title
      const response = await request.get('/api/command-search?q=getting')
      const results = (await response.json()) as ReadonlyArray<{
        entityType: string
        label: string
      }>

      // THEN: the generated markdown route surfaces as a page result by its
      // frontmatter title ("Getting Started"), not the single :param template
      expect(response.status()).toBe(200)
      const docPage = results.find(
        (r) => r.entityType === 'page' && r.label.toLowerCase().includes('getting')
      )
      expect(docPage).toBeDefined()
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-004: a content-directory result detailPath is the resolved /lang/slug URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a contentDir page mounted under a /docs/:slug route
      await startServerWithSchema({
        name: 'command-search-content-dir-url',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the palette searches for a generated markdown route
      const response = await request.get('/api/command-search?q=getting')
      const results = (await response.json()) as ReadonlyArray<{
        entityType: string
        label: string
        detailPath?: string
      }>

      // THEN: the result's detailPath is the resolved slug URL with no :param
      expect(response.status()).toBe(200)
      const docPage = results.find(
        (r) => r.entityType === 'page' && r.label.toLowerCase().includes('getting')
      )
      expect(docPage?.detailPath).toBe('/docs/getting-started')
      expect(docPage?.detailPath).not.toContain(':')
    }
  )

  // ==========================================================================
  // A search term is TEXT, not a pattern
  //
  // The predicate is a `LIKE '%<query>%'`, so an unescaped `%` or `_` a reader types would be
  // evaluated as a WILDCARD rather than as the character they are looking for, on both engines.
  // This is the shared helper's contract
  // (`src/infrastructure/database/sql/dialect-sql-helpers.ts`), specced through a call site with an
  // HTTP surface.
  //
  // The rule is the record filter's: escape `\`, `%` and `_` (escape character FIRST) and declare
  // `ESCAPE '\'`.
  //
  // Cross-dialect deliberately, because the two engines read an unescaped pattern DIFFERENTLY:
  //
  //   query        | Postgres                   | SQLite
  //   -------------|----------------------------|---------------------------
  //   `50%`        | 2 rows (over-matches)      | 2 rows (over-matches)
  //   `Draft_v2`   | 2 rows (over-matches)      | 2 rows (over-matches)
  //   `C:\Users`   | 0 rows — PG treats `\` as  | 1 row — SQLite has no
  //                | its DEFAULT LIKE escape    | default escape character
  //
  // On the backslash row, the same unescaped query finds a row on the zero-config default engine
  // and nothing on the other.
  //
  // It also shows why the two go together. Escaping metacharacters without declaring `ESCAPE` is
  // not a no-op — on SQLite, a pattern of `%50\%%` with no `ESCAPE` clause returns ZERO rows,
  // trading an over-match for a silent false negative. Escaping and `ESCAPE` ship together, or not
  // at all.
  // ==========================================================================

  /**
   * Five rows chosen so each metacharacter has a DECOY that a wildcard reading
   * would sweep in and a literal reading would not:
   *   - `Sale 500 units` contains `50` but not `50%`
   *   - `Draftxv2 report` matches `Draft_v2` only if `_` is a wildcard
   *   - `C:\Users\ada backup` is the row a swallowed escape character loses
   *
   * `body` is written too, and only because it is empty text: the table needs
   * TWO searchable columns to stay clear of the single-column case that test 006 below owns.
   * Leaving it NULL would let `COALESCE` fall through to it and change what `label` reports.
   */
  const LITERAL_TEXT_ROWS = `INSERT INTO notes (title, body) VALUES
     ('Sale 50% off', ''),
     ('Sale 500 units', ''),
     ('Draft_v2 report', ''),
     ('Draftxv2 report', ''),
     ('C:\\Users\\ada backup', '')`

  /**
   * TWO text columns, deliberately.
   *
   * A one-column table is a separate case, specced as 006 below. Keeping it out of THIS fixture is
   * what lets 005 fail for the reason its title states rather than for a neighbouring one.
   */
  const LITERAL_TEXT_APP = {
    name: 'command-search-literal-text',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'body', type: 'long-text' as const },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
  }

  eachDialect('A palette query matches its metacharacters literally', (dialect) => {
    test(
      'APP-PAGES-COMMAND-SEARCH-005: a query containing %, _ or \\ matches those characters as text, not as wildcards',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a searchable table holding text that contains LIKE metacharacters
        await startServerWithSchema(LITERAL_TEXT_APP, { databaseEngine: dialect })
        await executeQuery(LITERAL_TEXT_ROWS)

        /** The record labels the palette returns for `query`, in a stable order. */
        const labelsFor = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          return results
            .filter((r) => r.entityType === 'record')
            .map((r) => r.label)
            .sort()
        }

        // WHEN/THEN: an ordinary substring search still finds both rows that
        // contain it. This runs FIRST as a positive control: every assertion
        // below narrows a result set, and a search that had simply stopped
        // returning anything would satisfy the narrow ones for the wrong
        // reason.
        expect(await labelsFor('Sale')).toEqual(['Sale 50% off', 'Sale 500 units'])

        // WHEN/THEN: `%` is the character the reader typed. Read as a wildcard, it would return
        // `Sale 500 units` — which contains `50` but no percent sign — as a match for `50%`.
        expect(await labelsFor('50%')).toEqual(['Sale 50% off'])

        // WHEN/THEN: `_` is one character, not any character. Read as a wildcard, it would return
        // `Draftxv2 report` as a match for `Draft_v2`.
        expect(await labelsFor('Draft_v2')).toEqual(['Draft_v2 report'])

        // WHEN/THEN: a backslash survives as text. This is the arm that fails
        // if the escape character is not itself escaped FIRST: once `ESCAPE '\'`
        // is declared, an un-doubled `\U` in the pattern makes the row
        // unreachable on BOTH engines, which is how a Windows path stops being
        // searchable. Unescaped, it is also the only engine-dependent arm — Postgres finds nothing,
        // SQLite finds the row.
        expect(await labelsFor('C:\\Users')).toEqual(['C:\\Users\\ada backup'])
      }
    )
  })

  // ==========================================================================
  // A table with exactly ONE searchable column is still searchable
  //
  // A label is read from the first text column that holds a value. With two or more text columns
  // that is `COALESCE("title", "body")` and both engines accept it. With ONE, `COALESCE("title")`
  // is legal in PostgreSQL and rejected by SQLite, which requires at least two arguments:
  //
  //   SQLiteError: wrong number of arguments to function COALESCE()
  //
  // So the arity of one is its own case: an app whose only searchable table has a single text
  // column has a working palette on the ZERO-CONFIG DEFAULT engine as on Postgres.
  //
  // Asserting the ROW comes back, not merely that the status is 200: an error swallowed into the
  // empty-result path would satisfy a bare status check while leaving the palette blind.
  // ==========================================================================
  eachDialect('A single-text-column table is searchable', (dialect) => {
    test(
      'APP-PAGES-COMMAND-SEARCH-006: a table whose only searchable column is one text field returns its matching records',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: the minimal searchable table — exactly one text column
        await startServerWithSchema(
          {
            name: 'command-search-single-column',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await executeQuery(
          `INSERT INTO notes (title) VALUES ('Quarterly review'), ('Annual budget')`
        )

        // WHEN: the palette searches for text held in that single column
        const response = await request.get('/api/command-search?q=quarterly')

        // THEN: the request succeeds.
        expect(response.status()).toBe(200)

        // AND: the matching row is actually returned, labelled from that column.
        // Swallowing the error into an empty list would pass the status check
        // above and still leave every record unreachable from the palette.
        const results = (await response.json()) as ReadonlyArray<{
          entityType: string
          label: string
        }>
        expect(results.filter((r) => r.entityType === 'record').map((r) => r.label)).toEqual([
          'Quarterly review',
        ])
      }
    )
  })

  eachDialect('A translatable field is searchable in every language', (dialect) => {
    test(
      'APP-PAGES-COMMAND-SEARCH-021: a record is found by a word of any language of a translatable field and labelled with its default-language value',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a bilingual catalogue whose product names are translatable
        await startServerWithSchema(TRANSLATABLE_APP, { databaseEngine: dialect })
        await executeQuery(TRANSLATABLE_ROWS)
        // WHEN: the palette searches French, English, shared words and a language code
        // THEN: each word finds its records, labelled in English, and the code nothing
        await expectTranslatableSearchedInEveryLanguage(request)
      }
    )
  })

  // ── @regression tests ────────────────────────────────────────────────────
  //
  // Two: the regression below covers the page-indexing criteria, and `-REGRESSION-2` the
  // literal-text ones.

  test(
    'APP-PAGES-COMMAND-SEARCH-INDEX-REGRESSION: declared pages and contentDir markdown pages are searchable from one query',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an app mixing a static page, a :param template, and a contentDir
      await startServerWithSchema({
        name: 'command-search-regression',
        pages: [
          {
            id: '1',
            name: 'pricing',
            path: '/pricing',
            meta: { title: 'Pricing Plans' },
            components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
          },
          {
            id: '2',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-001: static page matched by title', async () => {
        const response = await request.get('/api/command-search?q=pricing')
        const results = (await response.json()) as ReadonlyArray<{ label: string }>
        expect(results.some((r) => r.label === 'Pricing Plans')).toBe(true)
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-002: :param template excluded', async () => {
        const response = await request.get('/api/command-search?q=docs')
        const results = (await response.json()) as ReadonlyArray<{ detailPath?: string }>
        expect(results.every((r) => !(r.detailPath ?? '').includes(':'))).toBe(true)
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-003: contentDir page indexed by frontmatter title', async () => {
        const response = await request.get('/api/command-search?q=getting')
        const results = (await response.json()) as ReadonlyArray<{ label: string }>
        expect(results.some((r) => r.label.toLowerCase().includes('getting'))).toBe(true)
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-004: contentDir result resolves to /docs/slug', async () => {
        const response = await request.get('/api/command-search?q=getting')
        const results = (await response.json()) as ReadonlyArray<{
          label: string
          detailPath?: string
        }>
        const hit = results.find((r) => r.label.toLowerCase().includes('getting'))
        expect(hit?.detailPath).toBe('/docs/getting-started')
      })

      {
        const labelsFor = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          return results
            .filter((r) => r.entityType === 'record')
            .map((r) => r.label)
            .sort()
        }

        await test.step('APP-PAGES-COMMAND-SEARCH-INDEX-REGRESSION-2: a reader can search for text containing LIKE metacharacters and get only the rows that contain it', async () => {
          // GIVEN: the literal-text corpus on the default engine. The per-engine
          // divergence is proved by the `eachDialect` @spec arm above; this pass
          // exists to keep the workflow rolled up, not to re-prove parity.
          await startServerWithSchema(LITERAL_TEXT_APP, { freshDatabase: true })
          await executeQuery(LITERAL_TEXT_ROWS)
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-005: an ordinary substring search is unaffected', async () => {
          expect(await labelsFor('Sale')).toEqual(['Sale 50% off', 'Sale 500 units'])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-005: %, _ and \\ match as text rather than as wildcards', async () => {
          expect(await labelsFor('50%')).toEqual(['Sale 50% off'])
          expect(await labelsFor('Draft_v2')).toEqual(['Draft_v2 report'])
          expect(await labelsFor('C:\\Users')).toEqual(['C:\\Users\\ada backup'])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-006: a single-text-column table is searchable', async () => {
          // A second app, because the arity is a property of the TABLE and this
          // one has to have exactly one searchable column.
          //
          // On SQLITE explicitly, unlike the steps above. `COALESCE` of one
          // argument is legal in PostgreSQL, so this step run on the default engine would stay
          // green without the arity guard, and a guard that cannot fail for its own criterion reads
          // as coverage while providing none.
          //
          // Naming the engine also hands this app a FRESH database, which the
          // step needs for a second reason: schema init matches an existing table
          // by `table.id`, not by name, so re-declaring id 1 with one field
          // against the corpus above reads as "drop `body`" and the destructive
          // guard refuses to start the server.
          await startServerWithSchema(
            {
              name: 'command-search-single-column-regression',
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: 'sqlite' }
          )
          await executeQuery(`INSERT INTO notes (title) VALUES ('Quarterly review')`)

          const response = await request.get('/api/command-search?q=quarterly')
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          expect(results.filter((r) => r.entityType === 'record').map((r) => r.label)).toEqual([
            'Quarterly review',
          ])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-021: a translatable field is searched in every language and labelled in the default one', async () => {
          // Back on the default engine, a fresh database for the bilingual catalogue.
          await startServerWithSchema(TRANSLATABLE_APP, { freshDatabase: true })
          await executeQuery(TRANSLATABLE_ROWS)
          await expectTranslatableSearchedInEveryLanguage(request)
        })
      }
    }
  )
})
