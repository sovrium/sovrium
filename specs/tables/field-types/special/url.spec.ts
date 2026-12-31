/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  getColumnInfo,
  getColumnMaxLength,
  getColumnNullability,
  getIndexCountForColumn,
} from '@/specs/fixtures'

/**
 * E2E Tests for URL Field
 *
 * Source: src/domain/models/app/table/field-types/url-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (7 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. URL
 * stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'text'`; nullability + index use the cross-dialect
 * catalog helpers. No sub-assertion is gated away: the declared-length cap reads through
 * `getColumnMaxLength` (255 on Postgres, `undefined` on SQLite, which has no per-column cap), and
 * the UNIQUE constraint is asserted through the index that backs it on either engine rather than
 * through `information_schema.table_constraints`. Behavioral duplicate-rejection, NOT-NULL
 * rejection and both-protocol storage are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SPECIAL-URL: URL Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-URL-001: should create PostgreSQL VARCHAR(255) column for URL storage when table configuration has url field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with url field 'website'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'companies',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'website', type: 'url' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL VARCHAR(255) column is created for URL storage
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name='companies' AND column_name='website'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('website')
      expect(columnInfo.data_type).toBe('character varying')
      expect(columnInfo.character_maximum_length).toBe(255)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        "INSERT INTO companies (website) VALUES ('https://example.com') RETURNING website"
      )
      // THEN: assertion
      expect(validInsert.website).toBe('https://example.com')
    }
  )

  test(
    'APP-TABLES-FIELD-URL-002: should store both protocols correctly when inserting URLs with different protocols',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with url field 'product_url'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'product_url', type: 'url' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: insert URLs with different protocols (http, https)
      // THEN: both protocols are stored correctly in VARCHAR column
      const httpsInsert = await executeQuery(
        "INSERT INTO products (product_url) VALUES ('https://secure.example.com/product/123') RETURNING product_url"
      )
      // THEN: assertion
      expect(httpsInsert.product_url).toBe('https://secure.example.com/product/123')

      const httpInsert = await executeQuery(
        "INSERT INTO products (product_url) VALUES ('http://legacy.example.com/item') RETURNING product_url"
      )
      // THEN: assertion
      expect(httpInsert.product_url).toBe('http://legacy.example.com/item')

      const bothStored = await executeQuery(
        "SELECT COUNT(*) as count FROM products WHERE product_url LIKE 'http%://%'"
      )
      // THEN: assertion
      expect(bothStored.count).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-URL-003: should reject duplicate URL when table has url field with unique constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'links' with url field 'url' (required, unique), existing row url='https://example.com'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'links',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'url', type: 'url', unique: true, required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(["INSERT INTO links (url) VALUES ('https://example.com')"])

      // WHEN: attempt to insert duplicate url='https://example.com'
      // THEN: PostgreSQL UNIQUE constraint rejects insertion
      const uniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='links' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%url%'"
      )
      // THEN: assertion
      expect(uniqueConstraint.count).toBe('1')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO links (url) VALUES ('https://example.com')")
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      const rowCount = await executeQuery('SELECT COUNT(*) as count FROM links')
      // THEN: assertion
      expect(rowCount.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-URL-004: should reject NULL value when table has required url field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'resources' with required url field 'resource_url'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'resources',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'resource_url', type: 'url', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: attempt to insert NULL value for required resource_url
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='resources' AND column_name='resource_url'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO resources (resource_url) VALUES ('https://cdn.example.com/file.pdf') RETURNING resource_url"
      )
      // THEN: assertion
      expect(validInsert.resource_url).toBe('https://cdn.example.com/file.pdf')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO resources (resource_url) VALUES (NULL)')
      ).rejects.toThrow(/violates not-null constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-URL-005: should look a bookmark up by its unique URL through its unique index, without a second index',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: bookmarks keyed by a unique URL, read by a "By URL" view that looks one up
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'bookmarks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'url', type: 'url', unique: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_url',
                name: 'By URL',
                filters: { field: 'url', operator: 'equals', value: 'x' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: the app has started
      const urlIndexes = await executeQuery(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'bookmarks' AND indexdef LIKE '%(url)%' ORDER BY indexname"
      )

      // THEN: the one index over the URL is the unique one, which serves the
      // view's look-up: the engine builds no second index beside it
      expect(urlIndexes.rows).toHaveLength(1)
      expect(String(urlIndexes.rows[0]?.indexdef)).toMatch(/^CREATE UNIQUE INDEX /)
      expect(String(urlIndexes.rows[0]?.indexname)).not.toMatch(/^sovrium_/)
    }
  )

  test(
    'APP-TABLES-FIELD-URL-006: should reject a malformed URL on form submission, requiring an explicit scheme',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public form bound to a table declaring a url column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'website', type: 'url' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'website', required: true },
            ],
          },
        ],
      })

      // WHEN: the submission carries a malformed URL
      // THEN: it is refused and NOT persisted. The form-submission path holds the same `url` rule
      // as the records API.
      const malformed = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Bad Site', website: 'definitely not a url' },
      })
      expect(malformed.status()).toBe(400)

      const afterMalformed = await executeQuery('SELECT COUNT(*) as count FROM leads')
      expect(afterMalformed.count).toBe('0')

      // THEN: a scheme-less host is ALSO refused. This strictness is the
      // contract, not an accident: a scheme-less value lands in an `href` as a
      // RELATIVE link and silently resolves against the current origin, so
      // accepting it would store a value that looks right and navigates wrong.
      const schemeless = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Scheme Missing', website: 'example.com' },
      })
      expect(schemeless.status()).toBe(400)

      const afterSchemeless = await executeQuery('SELECT COUNT(*) as count FROM leads')
      expect(afterSchemeless.count).toBe('0')

      // THEN: an absolute URL carrying a scheme is accepted
      const valid = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Good Site', website: 'https://example.com/docs' },
      })
      expect(valid.status()).toBe(201)

      const stored = await executeQuery('SELECT website FROM leads')
      expect(stored.website).toBe('https://example.com/docs')
    }
  )

  test(
    'APP-TABLES-FIELD-URL-007: should reject a malformed or scheme-less URL on update, leaving a row that already holds one editable through its other columns',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a table with a url column and one ordinary text column
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'website', type: 'url' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // GIVEN: a row that ALREADY holds a scheme-less value, written straight to
      // the table so it bypasses the API exactly as a row predating this rule
      // does. `url` compiles to a bare VARCHAR(255)/TEXT with no CHECK
      // constraint, so such rows are real in any pre-existing database.
      await executeQuery(
        "INSERT INTO leads (id, name, website) VALUES (1, 'Legacy Row', 'legacy-not-a-url')"
      )

      // WHEN: an update supplies a malformed URL
      // THEN: it is refused and NOT persisted. The status is 422, matching the
      // records-API create path (API-TABLES-RECORDS-CREATE-012). The public
      // form-submission path answers 400 for the same violation
      // (APP-TABLES-FIELD-URL-006) — two different seams with two different
      // envelopes, deliberately not harmonised here.
      const malformed = await request.patch('/api/tables/7/records/1', {
        data: { fields: { website: 'definitely not a url' } },
      })
      expect(malformed.status()).toBe(422)
      const body = await malformed.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('website')
      expect(body.message).toBe("Invalid URL format for field 'website'")

      const afterMalformed = await executeQuery('SELECT website FROM leads WHERE id = 1')
      expect(afterMalformed.website).toBe('legacy-not-a-url')

      // THEN: a scheme-less host is ALSO refused on update, matching the create
      // and form paths. An absolute URL is the contract — the published docs
      // say so in both locales — because a scheme-less value lands in an `href`
      // as a RELATIVE link and silently resolves against the current origin,
      // storing a value that looks right and navigates wrong.
      const schemeless = await request.patch('/api/tables/7/records/1', {
        data: { fields: { website: 'example.com' } },
      })
      expect(schemeless.status()).toBe(422)

      const afterSchemeless = await executeQuery('SELECT website FROM leads WHERE id = 1')
      expect(afterSchemeless.website).toBe('legacy-not-a-url')

      // THEN: an update that does NOT mention the url column still succeeds,
      // even though the row it targets holds a malformed value. The rule
      // inspects only columns the payload supplies; validating absent columns
      // would make every legacy row permanently unwritable.
      const untouched = await request.patch('/api/tables/7/records/1', {
        data: { fields: { name: 'Renamed Without Touching Website' } },
      })
      expect(untouched.status()).toBe(200)

      const afterUntouched = await executeQuery('SELECT name, website FROM leads WHERE id = 1')
      expect(afterUntouched.name).toBe('Renamed Without Touching Website')
      expect(afterUntouched.website).toBe('legacy-not-a-url')

      // THEN: an absolute URL carrying a scheme is accepted and replaces it
      const valid = await request.patch('/api/tables/7/records/1', {
        data: { fields: { website: 'https://example.com/docs' } },
      })
      expect(valid.status()).toBe(200)

      const afterValid = await executeQuery('SELECT website FROM leads WHERE id = 1')
      expect(afterValid.website).toBe('https://example.com/docs')
    }
  )

  test(
    'APP-TABLES-FIELD-URL-008: should accept only web addresses — http or https — refusing a script, inline-data, mail or credential-carrying address on every write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a table of suppliers whose website is a url column, written both
      // through the records API and through a public form
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'suppliers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'website', type: 'url' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'supplier-signup',
            title: 'Supplier sign-up',
            submitTo: { table: 'suppliers' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'website', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a record is created with an address that is not a web address
      // THEN: each is refused with the url field's message, and nothing is stored
      const refused = [
        'javascript:alert(document.domain)',
        'JavaScript:alert(1)',
        'data:text/html,<p>Not a page</p>',
        'vbscript:msgbox(1)',
        'mailto:orders@fournil.example',
        'ftp://files.fournil.example/catalogue.pdf',
        'https://buyer:secret@fournil.example/',
      ]
      for (const website of refused) {
        const response = await request.post('/api/tables/8/records', {
          data: { fields: { name: 'Fournil Dupont', website } },
        })
        expect(response.status(), website).toBe(422)
        const body = await response.json()
        expect(body.field).toBe('website')
        expect(body.message).toBe("Invalid URL format for field 'website'")
      }
      const afterCreates = await executeQuery('SELECT COUNT(*) as count FROM suppliers')
      expect(afterCreates.count).toBe('0')

      // WHEN: web addresses are written, whatever the case of their scheme
      // THEN: they are stored as written
      const secure = await request.post('/api/tables/8/records', {
        data: { fields: { name: 'Fournil Dupont', website: 'https://fournil.example/catalogue' } },
      })
      expect(secure.status()).toBe(201)
      const plain = await request.post('/api/tables/8/records', {
        data: { fields: { name: 'Moulin Garnier', website: 'HTTP://Moulin.example/Tarifs' } },
      })
      expect(plain.status()).toBe(201)
      const stored = await executeQuery('SELECT website FROM suppliers ORDER BY id')
      expect(stored.rows.map((row: { website: string }) => row.website)).toEqual([
        'https://fournil.example/catalogue',
        'HTTP://Moulin.example/Tarifs',
      ])

      // WHEN: an update replaces a web address with a script address
      const { id } = (await secure.json()) as { id: number | string }
      const update = await request.patch(`/api/tables/8/records/${id}`, {
        data: { fields: { website: 'javascript:alert(1)' } },
      })

      // THEN: it is refused and the stored address is kept
      expect(update.status()).toBe(422)
      const afterUpdate = await executeQuery(`SELECT website FROM suppliers WHERE id = ${id}`)
      expect(afterUpdate.website).toBe('https://fournil.example/catalogue')

      // WHEN: a public form submission carries a script address
      const submission = await request.post('/api/forms/supplier-signup/submissions', {
        data: { name: 'Fromagerie Leroux', website: 'javascript:alert(1)' },
      })

      // THEN: it is refused like any malformed address, and stores nothing
      expect(submission.status()).toBe(400)
      const afterForm = await executeQuery(
        "SELECT COUNT(*) as count FROM suppliers WHERE name = 'Fromagerie Leroux'"
      )
      expect(afterForm.count).toBe('0')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 8 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-URL-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-URL-REGRESSION: user can complete full url-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // Setup: Start server with URL fields demonstrating all configurations.
        // `leads` (default primary key) plus the `contact` form back the two
        // format-rule steps: 006 goes through the public form-submission seam,
        // 007 through the records-API update seam.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'website', type: 'url' },
                  { id: 3, name: 'primary_url', type: 'url', unique: true, required: true },
                  { id: 4, name: 'docs_url', type: 'url' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'by_docs',
                    name: 'By docs',
                    filters: { field: 'docs_url', operator: 'equals', value: 'x' },
                  },
                ],
              },
              {
                id: 2,
                name: 'leads',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'website', type: 'url' },
                ],
              },
            ],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [
                  { kind: 'table-field', column: 'name', required: true },
                  { kind: 'table-field', column: 'website', required: true },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        await test.step('APP-TABLES-FIELD-URL-001: Creates VARCHAR(255)/TEXT column for URL storage', async () => {
          // url stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) — both
          // normalize to 'text'; the column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'website')
          expect(info.normalizedType).toBe('text')
          expect(info.nullable).toBe(true)
          // The declared length cap, asserted on BOTH engines. Postgres declares
          // VARCHAR(255); SQLite has no per-column length cap at all, so the
          // helper reports `undefined` there.
          expect(await getColumnMaxLength(executeQuery, dialect, 'data', 'website')).toBe(
            dialect === 'postgres' ? 255 : undefined
          )
        })

        await test.step('APP-TABLES-FIELD-URL-002: Stores both protocols correctly', async () => {
          // WHEN: inserting URLs with HTTPS protocol
          const httpsInsert = await executeQuery(
            "INSERT INTO data (id, website, primary_url) VALUES (1, 'https://secure.example.com/product/123', 'https://unique1.example') RETURNING website"
          )
          // THEN: HTTPS URL is stored
          expect(httpsInsert.website).toBe('https://secure.example.com/product/123')

          // WHEN: inserting URLs with HTTP protocol
          const httpInsert = await executeQuery(
            "INSERT INTO data (id, website, primary_url) VALUES (2, 'http://legacy.example.com/item', 'https://unique2.example') RETURNING website"
          )
          // THEN: HTTP URL is stored
          expect(httpInsert.website).toBe('http://legacy.example.com/item')

          // WHEN: querying stored URLs (LIKE is portable)
          const bothStored = await executeQuery(
            "SELECT COUNT(*) as count FROM data WHERE website LIKE 'http%://%'"
          )
          // THEN: both protocols are stored
          expect(Number(bothStored.count)).toBe(2)
        })

        await test.step('APP-TABLES-FIELD-URL-003: Rejects duplicate URL with unique constraint', async () => {
          // The UNIQUE declaration itself, on BOTH engines — a UNIQUE constraint
          // is backed by an index on either, so the index count is a portable
          // proxy for `information_schema.table_constraints`, which SQLite has
          // no analog for. Without it the SQLite arm only saw the rejection
          // below, which an application-layer check could also have produced.
          expect(await getIndexCountForColumn(executeQuery, dialect, 'data', 'primary_url')).toBe(1)

          // Portable behavioral assertion: duplicate primary_url is rejected.
          await expect(
            executeQuery(
              "INSERT INTO data (id, website, primary_url) VALUES (3, 'https://test.example', 'https://unique1.example')"
            )
          ).rejects.toThrow(/duplicate key|unique constraint/i)
        })

        await test.step('APP-TABLES-FIELD-URL-004: Rejects NULL value when required', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const primaryNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'data',
            'primary_url'
          )
          // THEN: column has NOT NULL constraint
          expect(primaryNullable).toBe(false)

          // WHEN: attempting to insert NULL for required URL
          // THEN: NOT NULL constraint rejects insertion (broadened regex).
          await expect(
            executeQuery(
              "INSERT INTO data (id, website, primary_url) VALUES (4, 'https://test.example', NULL)"
            )
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-URL-005: The URL a view looks a record up by is indexed', async () => {
          // WHEN: checking for an index on the URL the view filters on, via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'docs_url')
          // THEN: at least one index covers the column
          expect(indexCount).toBeGreaterThan(0)
        })

        await test.step('APP-TABLES-FIELD-URL-006: should reject a malformed URL on form submission, requiring an explicit scheme', async () => {
          // WHEN: the submission carries a malformed URL
          // THEN: refused and NOT persisted
          const malformed = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Bad Site', website: 'definitely not a url' },
          })
          expect(malformed.status()).toBe(400)

          const afterMalformed = await executeQuery('SELECT COUNT(*) as count FROM leads')
          expect(Number(afterMalformed.count)).toBe(0)

          // THEN: a scheme-less host is ALSO refused. A scheme-less value lands
          // in an `href` as a RELATIVE link and silently resolves against the
          // current origin, so accepting it would store a value that looks
          // right and navigates wrong.
          const schemeless = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Scheme Missing', website: 'example.com' },
          })
          expect(schemeless.status()).toBe(400)

          const afterSchemeless = await executeQuery('SELECT COUNT(*) as count FROM leads')
          expect(Number(afterSchemeless.count)).toBe(0)

          // THEN: an absolute URL carrying a scheme is accepted
          const valid = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Good Site', website: 'https://example.com/docs' },
          })
          expect(valid.status()).toBe(201)

          const stored = await executeQuery('SELECT website FROM leads')
          expect(stored.website).toBe('https://example.com/docs')
        })

        await test.step('APP-TABLES-FIELD-URL-007: should reject a malformed or scheme-less URL on update, leaving a row that already holds one editable through its other columns', async () => {
          // GIVEN: a row that ALREADY holds a scheme-less value, written
          // straight to the table so it bypasses the API exactly as a row
          // predating the format rule does.
          await executeQuery(
            "INSERT INTO leads (id, name, website) VALUES (900, 'Legacy Row', 'legacy-not-a-url')"
          )

          // WHEN: an update supplies a malformed URL
          // THEN: refused with 422 — the records-API envelope, distinct from
          // the 400 the public form seam answers for the same violation.
          const malformed = await request.patch('/api/tables/2/records/900', {
            data: { fields: { website: 'definitely not a url' } },
          })
          expect(malformed.status()).toBe(422)
          const body = await malformed.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('website')

          const afterMalformed = await executeQuery('SELECT website FROM leads WHERE id = 900')
          expect(afterMalformed.website).toBe('legacy-not-a-url')

          // THEN: a scheme-less host is ALSO refused on update
          const schemeless = await request.patch('/api/tables/2/records/900', {
            data: { fields: { website: 'example.com' } },
          })
          expect(schemeless.status()).toBe(422)

          // THEN: an update that does NOT mention the url column still succeeds
          // on that legacy row — the rule inspects only supplied columns.
          const untouched = await request.patch('/api/tables/2/records/900', {
            data: { fields: { name: 'Renamed Without Touching Website' } },
          })
          expect(untouched.status()).toBe(200)

          const afterUntouched = await executeQuery(
            'SELECT name, website FROM leads WHERE id = 900'
          )
          expect(afterUntouched.name).toBe('Renamed Without Touching Website')
          expect(afterUntouched.website).toBe('legacy-not-a-url')

          // THEN: an absolute URL carrying a scheme is accepted and replaces it
          const valid = await request.patch('/api/tables/2/records/900', {
            data: { fields: { website: 'https://example.com/docs' } },
          })
          expect(valid.status()).toBe(200)

          const afterValid = await executeQuery('SELECT website FROM leads WHERE id = 900')
          expect(afterValid.website).toBe('https://example.com/docs')
        })

        await test.step('APP-TABLES-FIELD-URL-008: should accept only web addresses — http or https — refusing a script, inline-data, mail or credential-carrying address on every write', async () => {
          // WHEN: a record is created with an address that is not a web address
          // THEN: each is refused with the url field's message, and nothing is stored
          const before = await executeQuery('SELECT COUNT(*) as count FROM leads')
          const refused = [
            'javascript:alert(document.domain)',
            'JavaScript:alert(1)',
            'data:text/html,<p>Not a page</p>',
            'vbscript:msgbox(1)',
            'mailto:orders@fournil.example',
            'ftp://files.fournil.example/catalogue.pdf',
            'https://buyer:secret@fournil.example/',
          ]
          for (const website of refused) {
            const response = await request.post('/api/tables/2/records', {
              data: { fields: { name: 'Fournil Dupont', website } },
            })
            expect(response.status(), website).toBe(422)
            const body = await response.json()
            expect(body.field).toBe('website')
            expect(body.message).toBe("Invalid URL format for field 'website'")
          }
          const afterCreates = await executeQuery('SELECT COUNT(*) as count FROM leads')
          expect(Number(afterCreates.count)).toBe(Number(before.count))

          // WHEN: web addresses are written, whatever the case of their scheme
          // THEN: they are stored as written
          const plain = await request.post('/api/tables/2/records', {
            data: { fields: { name: 'Moulin Garnier', website: 'HTTP://Moulin.example/Tarifs' } },
          })
          expect(plain.status()).toBe(201)
          const stored = await executeQuery(
            "SELECT website FROM leads WHERE name = 'Moulin Garnier'"
          )
          expect(stored.website).toBe('HTTP://Moulin.example/Tarifs')

          // WHEN: an update replaces a web address with a script address
          // THEN: it is refused and the stored address is kept
          const update = await request.patch('/api/tables/2/records/900', {
            data: { fields: { website: 'javascript:alert(1)' } },
          })
          expect(update.status()).toBe(422)
          const afterUpdate = await executeQuery('SELECT website FROM leads WHERE id = 900')
          expect(afterUpdate.website).toBe('https://example.com/docs')

          // WHEN: a public form submission carries a script address
          // THEN: it is refused like any malformed address, and stores nothing
          const submission = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Fromagerie Leroux', website: 'javascript:alert(1)' },
          })
          expect(submission.status()).toBe(400)
          const afterForm = await executeQuery(
            "SELECT COUNT(*) as count FROM leads WHERE name = 'Fromagerie Leroux'"
          )
          expect(Number(afterForm.count)).toBe(0)
        })
      }
    )
  })
})
