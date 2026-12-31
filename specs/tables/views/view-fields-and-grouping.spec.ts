/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })
/**
 * E2E Tests for Table Views — Fields and Grouping
 *
 * Source: src/domain/models/app/tables/views/index.ts
 *
 * This file owns the CONFIG half of a view (which field a view exposes and how records are
 * grouped), asserted against the generated PostgreSQL VIEW via executeQuery. The API half — listing
 * views, reading a view definition, and reading records through a view — lives in
 * view-api-access.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-VIEWS-006: View Fields and Grouping', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'APP-TABLES-VIEW-FIELDS-001: should show only configured fields when a view has specific fields configured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view with specific fields configured (fields not in array are hidden)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'price', type: 'decimal' },
              { id: 4, name: 'internal_notes', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'public_view',
                name: 'Public View',
                fields: ['id', 'name', 'price'],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, price, internal_notes) VALUES ('Widget', 19.99, 'Internal note here')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: only configured fields should be included (internal_notes excluded)

      // View has only the specified columns
      const viewColumns = await executeQuery(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'public_view' ORDER BY ordinal_position"
      )
      expect(viewColumns.rows).toEqual([
        { column_name: 'id' },
        { column_name: 'name' },
        { column_name: 'price' },
      ])

      // View returns only visible fields
      const viewRecords = await executeQuery('SELECT * FROM public_view')
      expect(viewRecords).toHaveProperty('id')
      expect(viewRecords).toHaveProperty('name')
      expect(viewRecords).toHaveProperty('price')
      expect(viewRecords).not.toHaveProperty('internal_notes')
    }
  )

  test(
    'APP-TABLES-VIEW-FIELDS-002: should display fields in the specified order when a view has fields configured with custom order',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view with fields configured with custom order
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
              { id: 4, name: 'priority', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'ordered_view',
                name: 'Ordered View',
                fields: ['priority', 'status', 'title', 'id'],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (title, status, priority) VALUES ('Task 1', 'active', 'high')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: columns should appear in the specified order

      // View columns are in the specified order
      const viewColumns = await executeQuery(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'ordered_view' ORDER BY ordinal_position"
      )
      expect(viewColumns.rows).toEqual([
        { column_name: 'priority' },
        { column_name: 'status' },
        { column_name: 'title' },
        { column_name: 'id' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-FIELDS-003: should not show field when it is not included in the view fields array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view with a field excluded from the fields array
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'username', type: 'single-line-text' },
              { id: 3, name: 'email', type: 'single-line-text' },
              { id: 4, name: 'password', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'safe_view',
                name: 'Safe View',
                fields: ['id', 'username', 'email'],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO users (username, email, password) VALUES ('john_doe', 'john@example.com', 'secret_hash')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: excluded field (password) should not be accessible

      // View does not include password column
      const viewColumns = await executeQuery(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'safe_view' ORDER BY ordinal_position"
      )
      expect(viewColumns.rows).toEqual([
        { column_name: 'id' },
        { column_name: 'username' },
        { column_name: 'email' },
      ])

      // View record does not have password field
      const viewRecords = await executeQuery('SELECT * FROM safe_view')
      expect(viewRecords).not.toHaveProperty('password')
    }
  )

  test(
    'APP-TABLES-VIEW-FIELDS-004: should reject fields array containing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View fields array containing non-existent field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'custom_view',
                  name: 'Custom View',
                  fields: ['id', 'name', 'description'], // 'description' doesn't exist!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*description.*not found|view.*fields.*non-existent/i)
    }
  )

  test(
    'APP-TABLES-VIEW-GROUP-BY-001: should organize records into groups by status values when a view is grouped by status field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view grouped by status field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_status',
                name: 'By Status',
                groupBy: {
                  field: 'status',
                },
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (title, status) VALUES ('Task 1', 'active'), ('Task 2', 'completed'), ('Task 3', 'active')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records should be ordered by the groupBy field (status)

      // View exists in database
      const viewExists = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'by_status'"
      )
      expect(viewExists.count).toBe('1')

      // Records are ordered by groupBy field (grouping puts same values together)
      const viewRecords = await executeQuery('SELECT title, status FROM by_status')
      // Records with same status should be adjacent (grouped)
      expect(viewRecords.rows).toHaveLength(3)

      // Count records per status group
      const activeCount = await executeQuery(
        "SELECT COUNT(*) as count FROM by_status WHERE status = 'active'"
      )
      expect(activeCount.count).toBe('2')

      const completedCount = await executeQuery(
        "SELECT COUNT(*) as count FROM by_status WHERE status = 'completed'"
      )
      expect(completedCount.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-VIEW-GROUP-BY-002: should order groups alphabetically/numerically from lowest to highest when a view is grouped by field with ascending direction',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view grouped by field with ascending direction
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_priority_asc',
                name: 'By Priority (Asc)',
                groupBy: {
                  field: 'priority',
                  direction: 'asc',
                },
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO items (name, priority) VALUES ('Item 1', 3), ('Item 2', 1), ('Item 3', 2)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records should be ordered by groupBy field ascending (1, 2, 3)

      // View returns records ordered by priority ascending
      const viewRecords = await executeQuery('SELECT name, priority FROM by_priority_asc')
      expect(viewRecords.rows).toEqual([
        { name: 'Item 2', priority: 1 },
        { name: 'Item 3', priority: 2 },
        { name: 'Item 1', priority: 3 },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-GROUP-BY-003: should order groups from highest to lowest when a view is grouped by field with descending direction',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view grouped by field with descending direction
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'rating', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_rating_desc',
                name: 'By Rating (Desc)',
                groupBy: {
                  field: 'rating',
                  direction: 'desc',
                },
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, rating) VALUES ('Product 1', 3), ('Product 2', 5), ('Product 3', 4)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records should be ordered by groupBy field descending (5, 4, 3)

      // View returns records ordered by rating descending
      const viewRecords = await executeQuery('SELECT name, rating FROM by_rating_desc')
      expect(viewRecords.rows).toEqual([
        { name: 'Product 2', rating: 5 },
        { name: 'Product 3', rating: 4 },
        { name: 'Product 1', rating: 3 },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-GROUP-BY-004: should reject groupBy referencing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View groupBy referencing non-existent field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'grouped_view',
                  name: 'Grouped View',
                  groupBy: {
                    field: 'category', // 'category' doesn't exist!
                    direction: 'asc',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*category.*not found|groupBy.*references.*non-existent.*field/i)
    }
  )

  test(
    'APP-TABLES-VIEW-FIELDS-005: should create a view listing a button field on both engines, leaving the button out of its columns since a button stores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a task list whose saved view lists its title and an "Open" button
      const buttonViewApp = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'open',
                label: 'Open',
                type: 'button' as const,
                action: 'url' as const,
                url: 'https://example.com',
              },
            ],
            views: [{ id: 'all_tasks', name: 'All tasks', fields: ['title', 'open'] }],
          },
        ],
      }

      // WHEN: the app boots on PostgreSQL
      await startServerWithSchema(buttonViewApp)

      // THEN: the view exists with the title as its only column, and reads the tasks
      const pgColumns = await executeQuery(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'all_tasks' ORDER BY ordinal_position"
      )
      expect(pgColumns.rows).toEqual([{ column_name: 'title' }])
      await executeQuery(["INSERT INTO tasks (title) VALUES ('Renew the office lease')"])
      const pgRows = await executeQuery('SELECT * FROM all_tasks')
      expect(pgRows.rows).toEqual([{ title: 'Renew the office lease' }])

      // WHEN: the same app boots on SQLite
      await startServerWithSchema(buttonViewApp, {
        databaseEngine: 'sqlite',
        freshDatabase: true,
        mode: 'spawn',
      })

      // THEN: the same verdict: the view reads the tasks through the title alone
      await executeQuery(["INSERT INTO tasks (title) VALUES ('Book the auditor')"])
      const sqliteRows = await executeQuery('SELECT * FROM all_tasks')
      expect(sqliteRows.rows).toEqual([{ title: 'Book the auditor' }])
    }
  )

  test(
    'APP-TABLES-VIEW-FIELDS-006: a filter, sort or total through a view naming a table field the view does not list is answered 404, exactly as one naming a field the reader may not read or a field the table does not have',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a sales pipeline whose members read deals but not their margin, and a
      // "Titles" view listing only the title of each deal
      await startServerWithSchema({
        name: 'sales-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'integer' },
              { id: 3, name: 'margin', type: 'integer' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [{ field: 'margin', read: ['admin'], write: ['admin'] }],
            },
            views: [
              {
                id: 'titles',
                name: 'Titles',
                fields: ['title'],
                permissions: { read: 'authenticated' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO deals (title, amount, margin) VALUES ('Atelier Lumen renewal', 18000, 4200)"
      )
      await createAuthenticatedMember({ email: 'camille@sales-pipeline.test' })
      const filterOn = (field: string) =>
        encodeURIComponent(JSON.stringify({ and: [{ field, operator: 'equals', value: 18_000 }] }))
      const titles = '/api/tables/1/views/titles/records'

      // WHEN (control): she filters the view on a field it lists
      const onTitle = await request.get(
        `${titles}?filter=${encodeURIComponent(
          JSON.stringify({
            and: [{ field: 'title', operator: 'equals', value: 'Atelier Lumen renewal' }],
          })
        )}`
      )
      // THEN (control): the view answers its row
      expect(onTitle.status()).toBe(200)

      // WHEN: she filters it on a field the table has but the view does not list,
      // on the field she may not read, and on a field the table does not have
      const outsideView = await request.get(`${titles}?filter=${filterOn('amount')}`)
      const hidden = await request.get(`${titles}?filter=${filterOn('margin')}`)
      const missing = await request.get(`${titles}?filter=${filterOn('budget')}`)

      // THEN: all three get the same 404, which names no field
      expect(missing.status()).toBe(404)
      expect(hidden.status()).toBe(404)
      expect(outsideView.status()).toBe(404)
      const missingBody = await missing.text()
      expect(await outsideView.text()).toBe(missingBody)
      expect(await hidden.text()).toBe(missingBody)

      // WHEN: she sorts and totals the view by the field it does not list
      const sortedOutside = await request.get(`${titles}?sort=amount:desc`)
      const sortedMissing = await request.get(`${titles}?sort=budget:desc`)
      const totalOutside = await request.get(
        `${titles}?aggregate=${encodeURIComponent(JSON.stringify({ sum: ['amount'] }))}`
      )

      // THEN: each is answered as the field the table does not have
      expect(sortedOutside.status()).toBe(sortedMissing.status())
      expect(await sortedOutside.text()).toBe(await sortedMissing.text())
      expect(totalOutside.status()).toBe(404)
      expect(await totalOutside.text()).not.toContain('amount')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from the 10 @spec tests above.
  // Single-boot strategy: union the 6 happy-path tables/views into ONE Setup
  // step. The 2 schema-validation-throw steps keep their own per-test
  // startServerWithSchema() call because the call IS the test (the schema is
  // intentionally invalid and never produces a running server).
  // ============================================================================
  test(
    'APP-TABLES-VIEW-FIELDS-GROUPING-REGRESSION: developer configures view fields and grouping and the generated views honour both',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedMember }) => {
      test.setTimeout(120_000)

      await test.step('Setup: boot server with unioned tables schema covering all happy-path steps', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // FIELDS-001: configured fields hide internal_notes
              {
                id: 1,
                name: 'vf_fld_001',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'price', type: 'decimal' },
                  { id: 4, name: 'internal_notes', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_fld_001_public',
                    name: 'Public View',
                    fields: ['id', 'name', 'price'],
                  },
                ],
              },
              // FIELDS-002: custom field order
              {
                id: 2,
                name: 'vf_fld_002',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'status', type: 'single-line-text' },
                  { id: 4, name: 'priority', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_fld_002_ordered',
                    name: 'Ordered View',
                    fields: ['priority', 'status', 'title', 'id'],
                  },
                ],
              },
              // FIELDS-003: excluded password field
              {
                id: 3,
                name: 'vf_fld_003',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'username', type: 'single-line-text' },
                  { id: 3, name: 'email', type: 'single-line-text' },
                  { id: 4, name: 'password', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_fld_003_safe',
                    name: 'Safe View',
                    fields: ['id', 'username', 'email'],
                  },
                ],
              },
              // GROUP-BY-001: groupBy status
              {
                id: 4,
                name: 'vf_gb_001',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'status', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_gb_001_by_status',
                    name: 'By Status',
                    groupBy: { field: 'status' },
                  },
                ],
              },
              // GROUP-BY-002: groupBy priority asc
              {
                id: 5,
                name: 'vf_gb_002',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'priority', type: 'integer' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_gb_002_by_priority_asc',
                    name: 'By Priority (Asc)',
                    groupBy: { field: 'priority', direction: 'asc' },
                  },
                ],
              },
              // GROUP-BY-003: groupBy rating desc
              {
                id: 6,
                name: 'vf_gb_003',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'rating', type: 'integer' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'vf_gb_003_by_rating_desc',
                    name: 'By Rating (Desc)',
                    groupBy: { field: 'rating', direction: 'desc' },
                  },
                ],
              },
            ],
          },
          // Short rate-limit window so 24+ sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('APP-TABLES-VIEW-FIELDS-001: Show only configured fields when a view has specific fields configured', async () => {
        // GIVEN: a view with specific fields configured (fields not in array are hidden)
        await executeQuery([
          "INSERT INTO vf_fld_001 (name, price, internal_notes) VALUES ('Widget', 19.99, 'Internal note here')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: only configured fields should be included (internal_notes excluded)
        const viewColumns = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'vf_fld_001_public' ORDER BY ordinal_position"
        )
        expect(viewColumns.rows).toEqual([
          { column_name: 'id' },
          { column_name: 'name' },
          { column_name: 'price' },
        ])

        // View returns only visible fields
        const viewRecords = await executeQuery('SELECT * FROM vf_fld_001_public')
        expect(viewRecords).toHaveProperty('id')
        expect(viewRecords).toHaveProperty('name')
        expect(viewRecords).toHaveProperty('price')
        expect(viewRecords).not.toHaveProperty('internal_notes')
      })

      await test.step('APP-TABLES-VIEW-FIELDS-002: Display fields in the specified order when a view has fields config...', async () => {
        // GIVEN: a view with fields configured with custom order
        await executeQuery([
          "INSERT INTO vf_fld_002 (title, status, priority) VALUES ('Task 1', 'active', 'high')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: columns should appear in the specified order
        const viewColumns = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'vf_fld_002_ordered' ORDER BY ordinal_position"
        )
        expect(viewColumns.rows).toEqual([
          { column_name: 'priority' },
          { column_name: 'status' },
          { column_name: 'title' },
          { column_name: 'id' },
        ])
      })

      await test.step('APP-TABLES-VIEW-FIELDS-003: Not show field when it is not included in the view fields array', async () => {
        // GIVEN: a view with a field excluded from the fields array
        await executeQuery([
          "INSERT INTO vf_fld_003 (username, email, password) VALUES ('john_doe', 'john@example.com', 'secret_hash')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: excluded field (password) should not be accessible
        const viewColumns = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'vf_fld_003_safe' ORDER BY ordinal_position"
        )
        expect(viewColumns.rows).toEqual([
          { column_name: 'id' },
          { column_name: 'username' },
          { column_name: 'email' },
        ])

        // View record does not have password field
        const viewRecords = await executeQuery('SELECT * FROM vf_fld_003_safe')
        expect(viewRecords).not.toHaveProperty('password')
      })

      await test.step('APP-TABLES-VIEW-FIELDS-004: Reject fields array containing non-existent field', async () => {
        // GIVEN: View fields array containing non-existent field
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'custom_view',
                    name: 'Custom View',
                    fields: ['id', 'name', 'description'], // 'description' doesn't exist!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/field.*description.*not found|view.*fields.*non-existent/i)
      })

      await test.step('APP-TABLES-VIEW-GROUP-BY-001: Organize records into groups by status values when a view is groupe...', async () => {
        // GIVEN: a view grouped by status field
        await executeQuery([
          "INSERT INTO vf_gb_001 (title, status) VALUES ('Task 1', 'active'), ('Task 2', 'completed'), ('Task 3', 'active')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: records should be ordered by the groupBy field (status)
        const viewExists = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'vf_gb_001_by_status'"
        )
        expect(viewExists.count).toBe('1')

        // Records are ordered by groupBy field (grouping puts same values together)
        const viewRecords = await executeQuery('SELECT title, status FROM vf_gb_001_by_status')
        // Records with same status should be adjacent (grouped)
        expect(viewRecords.rows).toHaveLength(3)

        // Count records per status group
        const activeCount = await executeQuery(
          "SELECT COUNT(*) as count FROM vf_gb_001_by_status WHERE status = 'active'"
        )
        expect(activeCount.count).toBe('2')

        const completedCount = await executeQuery(
          "SELECT COUNT(*) as count FROM vf_gb_001_by_status WHERE status = 'completed'"
        )
        expect(completedCount.count).toBe('1')
      })

      await test.step('APP-TABLES-VIEW-GROUP-BY-002: Order groups alphabetically/numerically from lowest to highest when...', async () => {
        // GIVEN: a view grouped by field with ascending direction
        await executeQuery([
          "INSERT INTO vf_gb_002 (name, priority) VALUES ('Item 1', 3), ('Item 2', 1), ('Item 3', 2)",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: records should be ordered by groupBy field ascending (1, 2, 3)
        const viewRecords = await executeQuery(
          'SELECT name, priority FROM vf_gb_002_by_priority_asc'
        )
        expect(viewRecords.rows).toEqual([
          { name: 'Item 2', priority: 1 },
          { name: 'Item 3', priority: 2 },
          { name: 'Item 1', priority: 3 },
        ])
      })

      await test.step('APP-TABLES-VIEW-GROUP-BY-003: Order groups from highest to lowest when a view is grouped by field...', async () => {
        // GIVEN: a view grouped by field with descending direction
        await executeQuery([
          "INSERT INTO vf_gb_003 (name, rating) VALUES ('Product 1', 3), ('Product 2', 5), ('Product 3', 4)",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: records should be ordered by groupBy field descending (5, 4, 3)
        const viewRecords = await executeQuery('SELECT name, rating FROM vf_gb_003_by_rating_desc')
        expect(viewRecords.rows).toEqual([
          { name: 'Product 2', rating: 5 },
          { name: 'Product 3', rating: 4 },
          { name: 'Product 1', rating: 3 },
        ])
      })

      await test.step('APP-TABLES-VIEW-GROUP-BY-004: Reject groupBy referencing non-existent field', async () => {
        // GIVEN: View groupBy referencing non-existent field
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'grouped_view',
                    name: 'Grouped View',
                    groupBy: {
                      field: 'category', // 'category' doesn't exist!
                      direction: 'asc',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/field.*category.*not found|groupBy.*references.*non-existent.*field/i)
      })

      await test.step('APP-TABLES-VIEW-FIELDS-005: Create a view listing a button field on both engines, without a column for the button', async () => {
        // GIVEN: a task list whose saved view lists its title and an "Open" button
        const buttonViewApp = {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'open',
                  label: 'Open',
                  type: 'button' as const,
                  action: 'url' as const,
                  url: 'https://example.com',
                },
              ],
              views: [{ id: 'all_tasks', name: 'All tasks', fields: ['title', 'open'] }],
            },
          ],
        }

        // WHEN: the app boots on PostgreSQL
        await startServerWithSchema(buttonViewApp, { freshDatabase: true })

        // THEN: the view exists with the title as its only column, and reads the tasks
        const pgColumns = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'all_tasks' ORDER BY ordinal_position"
        )
        expect(pgColumns.rows).toEqual([{ column_name: 'title' }])
        await executeQuery(["INSERT INTO tasks (title) VALUES ('Renew the office lease')"])
        const pgRows = await executeQuery('SELECT * FROM all_tasks')
        expect(pgRows.rows).toEqual([{ title: 'Renew the office lease' }])

        // WHEN: the same app boots on SQLite
        await startServerWithSchema(buttonViewApp, {
          databaseEngine: 'sqlite',
          freshDatabase: true,
          mode: 'spawn',
        })

        // THEN: the same verdict: the view reads the tasks through the title alone
        await executeQuery(["INSERT INTO tasks (title) VALUES ('Book the auditor')"])
        const sqliteRows = await executeQuery('SELECT * FROM all_tasks')
        expect(sqliteRows.rows).toEqual([{ title: 'Book the auditor' }])
      })

      await test.step('APP-TABLES-VIEW-FIELDS-006: a filter, sort or total through a view on a field it does not list is answered 404, as a hidden or missing field', async () => {
        await startServerWithSchema(
          {
            name: 'sales-pipeline',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'deals',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'amount', type: 'integer' },
                  { id: 3, name: 'margin', type: 'integer' },
                ],
                permissions: {
                  read: 'authenticated',
                  fields: [{ field: 'margin', read: ['admin'], write: ['admin'] }],
                },
                views: [
                  {
                    id: 'titles',
                    name: 'Titles',
                    fields: ['title'],
                    permissions: { read: 'authenticated' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO deals (title, amount, margin) VALUES ('Atelier Lumen renewal', 18000, 4200)"
        )
        await createAuthenticatedMember({ email: 'camille@sales-pipeline.test' })
        const filterOn = (field: string) =>
          encodeURIComponent(
            JSON.stringify({ and: [{ field, operator: 'equals', value: 18_000 }] })
          )
        const titles = '/api/tables/1/views/titles/records'
        const onTitle = await request.get(
          `${titles}?filter=${encodeURIComponent(
            JSON.stringify({
              and: [{ field: 'title', operator: 'equals', value: 'Atelier Lumen renewal' }],
            })
          )}`
        )
        expect(onTitle.status()).toBe(200)
        const outsideView = await request.get(`${titles}?filter=${filterOn('amount')}`)
        const hidden = await request.get(`${titles}?filter=${filterOn('margin')}`)
        const missing = await request.get(`${titles}?filter=${filterOn('budget')}`)
        expect(missing.status()).toBe(404)
        expect(hidden.status()).toBe(404)
        expect(outsideView.status()).toBe(404)
        const missingBody = await missing.text()
        expect(await outsideView.text()).toBe(missingBody)
        expect(await hidden.text()).toBe(missingBody)
        const sortedOutside = await request.get(`${titles}?sort=amount:desc`)
        const sortedMissing = await request.get(`${titles}?sort=budget:desc`)
        const totalOutside = await request.get(
          `${titles}?aggregate=${encodeURIComponent(JSON.stringify({ sum: ['amount'] }))}`
        )
        expect(sortedOutside.status()).toBe(sortedMissing.status())
        expect(await sortedOutside.text()).toBe(await sortedMissing.text())
        expect(totalOutside.status()).toBe(404)
        expect(await totalOutside.text()).not.toContain('amount')
      })
    }
  )
})
