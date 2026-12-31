/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Created At Field
 *
 * Source: src/domain/models/app/table/field-types/created-at-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-FIELD-TYPES-SYSTEM-CREATED-AT: Created At Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-001: should create PostgreSQL TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'records',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='records' AND column_name='created_at'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toMatch(/timestamp/)
      // THEN: assertion (CURRENT_TIMESTAMP is equivalent to now() in PostgreSQL)
      expect(columnInfo.column_default).toMatch(/now|CURRENT_TIMESTAMP/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-002: should automatically set timestamp when row is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const insert = await executeQuery(
        'INSERT INTO posts (id) VALUES (DEFAULT) RETURNING created_at'
      )
      // THEN: assertion
      expect(insert.created_at).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-003: should be immutable after creation (no updates allowed)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'logs',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(['INSERT INTO logs (id) VALUES (1)'])

      // Update should not modify created_at (or should be prevented)
      await executeQuery(["UPDATE logs SET created_at = '2020-01-01 00:00:00+00' WHERE id = 1"])

      // WHEN: executing query
      const result = await executeQuery('SELECT created_at FROM logs WHERE id = 1')
      // created_at should still be recent (not 2020)
      const createdDate = new Date(result.created_at)
      // THEN: assertion
      expect(createdDate.getFullYear()).toBeGreaterThan(2020)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-004: should reject NULL values (always required)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='events' AND column_name='created_at'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-005: should index the created time a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: audit entries read by a "Recently created" view listing them by created_at, newest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'audit',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            views: [
              {
                id: 'recent',
                name: 'Recently created',
                sorts: [{ field: 'created_at', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_audit_created_at'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_audit_created_at')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-006: a created-at field declaring timeZone Europe/Paris and European dates reads 17/11/2026 15:20 for a record created at 14:20 UTC on a page, in the grid and on the record page, while the API answers the stored instant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a help desk whose requests show when they were opened in Paris
      // time, on a 24-hour clock with European dates, and a second creation
      // stamp declaring no option as the control.
      await startServerWithSchema({
        name: 'help-desk',
        tables: [
          {
            id: 1,
            name: 'requests',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              {
                id: 2,
                name: 'opened_at',
                type: 'created-at',
                timeZone: 'Europe/Paris',
                dateFormat: 'European',
                timeFormat: '24-hour',
              },
              { id: 3, name: 'logged_at', type: 'created-at' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'requests',
            path: '/requests',
            meta: { lang: 'en-GB', title: 'Requests', description: 'Open requests' },
            components: [
              {
                type: 'list',
                props: { 'data-testid': 'opened-list' },
                dataSource: { table: 'requests' },
                children: [{ type: 'text', element: 'p', content: 'Opened $record.opened_at' }],
              },
              {
                type: 'table',
                props: { 'data-testid': 'requests-grid' },
                dataSource: { table: 'requests' },
                columns: [
                  { field: 'reference', label: 'Reference' },
                  { field: 'opened_at', label: 'Opened' },
                  { field: 'logged_at', label: 'Logged' },
                ],
              },
            ],
          },
          {
            name: 'request',
            path: '/requests/:reference',
            meta: { lang: 'en-GB', title: 'Request $record.reference', description: 'A request' },
            collection: { table: 'requests', slugField: 'reference' },
            components: [
              { type: 'record-field', props: { id: 'rf-opened', field: 'opened_at' } },
              { type: 'record-field', props: { id: 'rf-logged', field: 'logged_at' } },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO requests (reference, opened_at, logged_at) VALUES ('REQ-1042', '2026-11-17T14:20:00Z', '2026-11-17T14:20:00Z')",
      ])

      // WHEN: the operator opens the requests page
      await page.goto('/requests')

      // THEN: the list and the grid read the opening in Paris time, 15:20 on
      // 17/11/2026, and the stamp declaring no option still reads 14:20 UTC
      await expect(page.getByTestId('opened-list')).toContainText('17/11/2026')
      await expect(page.getByTestId('opened-list')).toContainText('15:20')
      const grid = page.getByTestId('requests-grid')
      await expect(grid.locator('td[data-field="opened_at"]')).toContainText('17/11/2026')
      await expect(grid.locator('td[data-field="opened_at"]')).toContainText('15:20')
      await expect(grid.locator('td[data-field="logged_at"]')).toContainText('14:20')

      // WHEN: the operator opens the request's own page
      await page.goto('/requests/REQ-1042')

      // THEN: it reads the same 15:20, and the control the same 14:20
      await expect(page.locator('#rf-opened')).toContainText('17/11/2026')
      await expect(page.locator('#rf-opened')).toContainText('15:20')
      await expect(page.locator('#rf-logged')).toContainText('14:20')

      // WHEN: a client reads the record through the records API
      const response = await page.request.get('/api/tables/requests/records')
      expect(response.status()).toBe(200)
      const body: { records: readonly { fields: Readonly<Record<string, unknown>> }[] } =
        await response.json()

      // THEN: the stored instant comes back unchanged, in ISO 8601 UTC
      expect(String(body.records[0]?.fields.opened_at)).toMatch(/^2026-11-17T14:20:00(\.000)?Z$/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-007: a created-at pattern naming a letter outside the date tokens is refused when the app starts, naming the table and the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a creation stamp printed with `hh`, a 12-hour hour the date
      // patterns do not hold (the 12-hour clock is timeFormat: 12-hour)
      // WHEN: the app starts
      const message = await startServerWithSchema(
        {
          name: 'help-desk',
          tables: [
            {
              id: 1,
              name: 'requests',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' },
                { id: 2, name: 'opened_at', type: 'created-at', format: 'd MMMM yyyy, hh:mm' },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { mode: 'spawn' }
      ).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming the table, the field and the letter
      expect(message, 'a pattern the stamp cannot print must be refused').not.toBe('')
      expect(message).toContain('requests')
      expect(message).toContain('opened_at')
      expect(message).toContain('"hh"')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-AT-REGRESSION: user can complete full created-at-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // Setup: Start server with created-at fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'created_at', type: 'created-at' },
              { id: 2, name: 'created_at_indexed', type: 'created-at' },
            ],
            views: [
              {
                id: 'recent',
                name: 'Recently created',
                sorts: [{ field: 'created_at_indexed', direction: 'desc' }],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-001: Creates PostgreSQL TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP', async () => {
        // WHEN: querying column info for created-at field
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='data' AND column_name='created_at'"
        )
        // THEN: TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP is created
        expect(columnInfo.data_type).toMatch(/timestamp/)
        expect(columnInfo.column_default).toMatch(/now|CURRENT_TIMESTAMP/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-002: Automatically sets timestamp when row is created', async () => {
        // WHEN: inserting a new row
        const insert = await executeQuery('INSERT INTO data DEFAULT VALUES RETURNING created_at')
        // THEN: created_at is automatically populated
        expect(insert.created_at).toBeTruthy()
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-003: Remains immutable after creation', async () => {
        // WHEN: inserting a row and then attempting to update created_at
        const inserted = await executeQuery(
          'INSERT INTO data DEFAULT VALUES RETURNING id, created_at'
        )
        await executeQuery(
          `UPDATE data SET created_at = '2020-01-01 00:00:00+00' WHERE id = ${inserted.id}`
        )
        const result = await executeQuery(`SELECT created_at FROM data WHERE id = ${inserted.id}`)
        const createdDate = new Date(result.created_at)
        // THEN: created_at remains unchanged (year is still recent, not 2020)
        expect(createdDate.getFullYear()).toBeGreaterThan(2020)
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-004: Rejects NULL values (always required)', async () => {
        // WHEN: checking NOT NULL constraint
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='created_at'"
        )
        // THEN: column has NOT NULL constraint
        expect(notNullCheck.is_nullable).toBe('NO')
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-005: The created time a view sorts on is indexed', async () => {
        // WHEN: checking for btree index on indexed created-at field
        const indexExists = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_data_created_at_indexed'"
        )
        // THEN: btree index exists
        expect(indexExists.indexname).toBe('sovrium_data_created_at_indexed')
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-006: a stamp declaring timeZone and European dates reads 17/11/2026 15:20 on a page, in the grid and on the record page', async () => {
        await startServerWithSchema(
          {
            name: 'help-desk',
            tables: [
              {
                id: 1,
                name: 'requests',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'opened_at',
                    type: 'created-at',
                    timeZone: 'Europe/Paris',
                    dateFormat: 'European',
                    timeFormat: '24-hour',
                  },
                  { id: 3, name: 'logged_at', type: 'created-at' },
                ],
                permissions: { read: 'all' },
              },
            ],
            pages: [
              {
                name: 'requests',
                path: '/requests',
                meta: { lang: 'en-GB', title: 'Requests', description: 'Open requests' },
                components: [
                  {
                    type: 'list',
                    props: { 'data-testid': 'opened-list' },
                    dataSource: { table: 'requests' },
                    children: [{ type: 'text', element: 'p', content: 'Opened $record.opened_at' }],
                  },
                  {
                    type: 'table',
                    props: { 'data-testid': 'requests-grid' },
                    dataSource: { table: 'requests' },
                    columns: [
                      { field: 'reference', label: 'Reference' },
                      { field: 'opened_at', label: 'Opened' },
                      { field: 'logged_at', label: 'Logged' },
                    ],
                  },
                ],
              },
              {
                name: 'request',
                path: '/requests/:reference',
                meta: {
                  lang: 'en-GB',
                  title: 'Request $record.reference',
                  description: 'A request',
                },
                collection: { table: 'requests', slugField: 'reference' },
                components: [
                  { type: 'record-field', props: { id: 'rf-opened', field: 'opened_at' } },
                  { type: 'record-field', props: { id: 'rf-logged', field: 'logged_at' } },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO requests (reference, opened_at, logged_at) VALUES ('REQ-1042', '2026-11-17T14:20:00Z', '2026-11-17T14:20:00Z')",
        ])
        await page.goto('/requests')
        await expect(page.getByTestId('opened-list')).toContainText('17/11/2026')
        await expect(page.getByTestId('opened-list')).toContainText('15:20')
        const grid = page.getByTestId('requests-grid')
        await expect(grid.locator('td[data-field="opened_at"]')).toContainText('17/11/2026 15:20')
        await expect(grid.locator('td[data-field="logged_at"]')).toContainText('14:20')
        await page.goto('/requests/REQ-1042')
        await expect(page.locator('#rf-opened')).toContainText('17/11/2026')
        await expect(page.locator('#rf-opened')).toContainText('15:20')
        await expect(page.locator('#rf-logged')).toContainText('14:20')
        const response = await page.request.get('/api/tables/requests/records')
        const body: { records: readonly { fields: Readonly<Record<string, unknown>> }[] } =
          await response.json()
        expect(String(body.records[0]?.fields.opened_at)).toMatch(/^2026-11-17T14:20:00(\.000)?Z$/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-AT-007: a stamp pattern naming a letter outside the date tokens is refused at boot', async () => {
        const message = await startServerWithSchema(
          {
            name: 'help-desk',
            tables: [
              {
                id: 1,
                name: 'requests',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  { id: 2, name: 'opened_at', type: 'created-at', format: 'd MMMM yyyy, hh:mm' },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          { mode: 'spawn' }
        ).then(
          () => '',
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(message).toContain('requests')
        expect(message).toContain('opened_at')
        expect(message).toContain('"hh"')
      })
    }
  )
})
