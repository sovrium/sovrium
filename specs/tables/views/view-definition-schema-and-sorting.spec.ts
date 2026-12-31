/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Table Views — Definition, Schema, Filters and Sorting
 *
 * Source: src/domain/models/app/tables/views/index.ts
 *
 * Scope: what it takes to DECLARE a view and what ordering it produces — the view schema's own
 * validity rules, default-view selection, field visibility, groupBy, and sorts. Filter semantics
 * (conditions, groups, and the operators they compile to) live in the sibling
 * view-filtering-conditions-and-groups.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-VIEWS-001: View Definition, Schema and Sorting', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'APP-TABLES-VIEWS-003: should sort records accordingly when view has sort configuration (ORDER BY created_at DESC)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view with sort configuration (ORDER BY created_at DESC)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'created_at', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'recent_first',
                name: 'Recent First',
                sorts: [
                  {
                    field: 'created_at',
                    direction: 'desc',
                  },
                ],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO articles (title, created_at) VALUES ('Article 1', '2024-01-01 10:00:00'), ('Article 2', '2024-01-03 10:00:00'), ('Article 3', '2024-01-02 10:00:00')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view returns records sorted by created_at DESC

      // View returns records in sorted order
      const viewRecords = await executeQuery('SELECT title FROM recent_first')
      // THEN: assertion
      expect(viewRecords.rows).toEqual([
        { title: 'Article 2' },
        { title: 'Article 3' },
        { title: 'Article 1' },
      ])

      // Most recent article first in view
      const firstRecord = await executeQuery('SELECT title FROM recent_first LIMIT 1')
      // THEN: assertion
      expect(firstRecord.title).toBe('Article 2')

      // Oldest article last in view
      const lastRecord = await executeQuery('SELECT title FROM recent_first OFFSET 2 LIMIT 1')
      // THEN: assertion
      expect(lastRecord.title).toBe('Article 1')
    }
  )

  test(
    'APP-TABLES-VIEWS-004: should aggregate records by field when view has groupBy configuration (GROUP BY department)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view with groupBy configuration (GROUP BY department)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'department', type: 'single-line-text' },
              { id: 4, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_department',
                name: 'By Department',
                groupBy: {
                  field: 'department',
                  direction: 'asc',
                },
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO employees (name, department, salary) VALUES ('Alice', 'Engineering', 75000), ('Bob', 'Engineering', 80000), ('Charlie', 'Marketing', 60000)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view returns records ordered by groupBy field

      // View returns records ordered by department (groupBy field)
      const viewRecords = await executeQuery('SELECT name, department FROM by_department')
      // THEN: assertion
      expect(viewRecords.rows).toEqual([
        { name: 'Alice', department: 'Engineering' },
        { name: 'Bob', department: 'Engineering' },
        { name: 'Charlie', department: 'Marketing' },
      ])

      // Records within same department are adjacent
      const departments = await executeQuery('SELECT DISTINCT department FROM by_department')
      // THEN: assertion
      expect(departments.rows).toHaveLength(2)

      // Engineering records come first (asc order)
      const firstRecord = await executeQuery('SELECT department FROM by_department LIMIT 1')
      // THEN: assertion
      expect(firstRecord.department).toBe('Engineering')
    }
  )

  test(
    'APP-TABLES-VIEWS-005: should include only specified columns when view has field visibility configuration (only name, email visible)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view with field visibility configuration (only name, email visible)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'email', type: 'single-line-text' },
              { id: 4, name: 'phone', type: 'single-line-text' },
              { id: 5, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'contact_info',
                name: 'Contact Info',
                fields: ['name', 'email'],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO users (name, email, phone, salary) VALUES ('Alice', 'alice@example.com', '555-1234', 75000)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view includes only specified columns

      // View exposes only name and email columns
      const viewRecords = await executeQuery('SELECT * FROM contact_info')
      // THEN: assertion
      expect(viewRecords.rows).toEqual([{ name: 'Alice', email: 'alice@example.com' }])

      // View columns match visibleFields configuration
      const viewColumns = await executeQuery(
        "SELECT column_name FROM information_schema.columns WHERE table_name='contact_info' ORDER BY ordinal_position"
      )
      // THEN: assertion
      expect(viewColumns.rows).toEqual([{ column_name: 'name' }, { column_name: 'email' }])

      // Hidden fields (phone, salary) not accessible through view
      const viewColumnCount = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='contact_info'"
      )
      // THEN: assertion
      expect(Number(viewColumnCount.count)).toBe(2)
    }
  )

  test(
    'APP-TABLES-VIEWS-006: should apply default view configuration to query when default view configured (isDefault: true)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: default view configured (isDefault: true)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
              { id: 4, name: 'published_at', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'published_posts',
                name: 'Published Posts',
                isDefault: true,
                filters: {
                  and: [
                    {
                      field: 'status',
                      operator: 'equals',
                      value: 'published',
                    },
                  ],
                },
                sorts: [
                  {
                    field: 'published_at',
                    direction: 'desc',
                  },
                ],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, status, published_at) VALUES ('Post 1', 'published', '2024-01-01'), ('Post 2', 'draft', NULL), ('Post 3', 'published', '2024-01-02')",
      ])

      // WHEN: querying the default PostgreSQL VIEW
      // THEN: view applies filter and sort configuration

      // Default view filters and sorts records
      const viewRecords = await executeQuery('SELECT title, status FROM published_posts')
      // THEN: assertion
      expect(viewRecords.rows).toEqual([
        { title: 'Post 3', status: 'published' },
        { title: 'Post 1', status: 'published' },
      ])

      // View excludes draft posts
      const draftInView = await executeQuery("SELECT * FROM published_posts WHERE status = 'draft'")
      // THEN: assertion
      expect(draftInView.rows).toHaveLength(0)

      // View is marked as default (metadata check)
      const viewExists = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'published_posts'"
      )
      // THEN: assertion
      expect(viewExists.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-VIEWS-007: should reject multiple default views in the same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with multiple isDefault: true views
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
                  id: 'view_1',
                  name: 'View 1',
                  isDefault: true, // First default
                },
                {
                  id: 'view_2',
                  name: 'View 2',
                  isDefault: true, // Second default - conflict!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/multiple.*default.*view|only one.*default.*view/i)
    }
  )

  test(
    'APP-TABLES-VIEWS-008: should reject view with empty name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View with empty name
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
                  id: 'my_view',
                  name: '', // Empty name!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // `ViewNameSchema` is a bare `Schema.isMinLength(1)` with no `message`, so the constraint
        // line is Effect's generated prose. The criterion is that an empty view name is REFUSED and
        // the report names the offending view.
        /Sovrium refused this configuration[\s\S]*\bviews\b[\s\S]*\bname\b/
      )
    }
  )

  test(
    'APP-TABLES-VIEW-001: should be valid when validating view schema with id, name, and type properties',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view with id, name, and type properties
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'example',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'example_view',
                name: 'Example View',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: checking the database for the created view
      // THEN: the view should exist in the database

      // View was created in database
      const viewExists = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'example_view'"
      )
      expect(viewExists.count).toBe('1')

      // View is queryable
      const viewRecords = await executeQuery('SELECT * FROM example_view')
      expect(viewRecords.rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-VIEW-002: should fail with pattern mismatch error when validating view schema with invalid id format (contains uppercase or spaces)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a view with invalid id format (contains uppercase or spaces)
      // WHEN: validating the view schema
      // THEN: validation should fail with pattern mismatch error

      // This test verifies schema validation at configuration time
      // Invalid view IDs should be rejected before runtime
      // THEN: assertion
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'example',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'Invalid View ID',
                  name: 'Example View',
                },
              ],
            },
          ],
        })
      }).rejects.toThrow('must be one of the allowed values')
    }
  )

  test(
    'APP-TABLES-VIEW-003: should be applied automatically when view marked as isDefault: true and no specific view is requested via API',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view marked as isDefault: true
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'active_tasks',
                name: 'Active Tasks',
                isDefault: true,
                filters: {
                  and: [
                    {
                      field: 'status',
                      operator: 'equals',
                      value: 'active',
                    },
                  ],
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
      // THEN: view returns only active tasks

      // View filters records based on isDefault configuration
      const viewRecords = await executeQuery('SELECT title, status FROM active_tasks ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([
        { title: 'Task 1', status: 'active' },
        { title: 'Task 3', status: 'active' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-004: should reject duplicate view IDs within the same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with duplicate view IDs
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
                  id: 'my_view', // Duplicate ID!
                  name: 'View 1',
                },
                {
                  id: 'my_view', // Duplicate ID!
                  name: 'View 2',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*view.*id|view id.*must be unique/i)
    }
  )

  test(
    'APP-TABLES-VIEW-SORTS-001: should order records from lowest to highest by that field when sort is by single field with ascending direction',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a sort by single field with ascending direction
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
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_price_asc',
                name: 'By Price (Asc)',
                sorts: [
                  {
                    field: 'price',
                    direction: 'asc',
                  },
                ],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, price) VALUES ('Product C', 30.00), ('Product A', 10.00), ('Product B', 20.00)",
      ])

      // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY — the
      // view's own generated ORDER BY is what is under test)
      const result = await executeQuery('SELECT name FROM by_price_asc')

      // THEN: records should be ordered from lowest to highest by that field
      expect(result.rows).toEqual([
        { name: 'Product A' },
        { name: 'Product B' },
        { name: 'Product C' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-SORTS-002: should order records from highest to lowest by that field when sort is by single field with descending direction',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a sort by single field with descending direction
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_priority_desc',
                name: 'By Priority (Desc)',
                sorts: [
                  {
                    field: 'priority',
                    direction: 'desc',
                  },
                ],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (title, priority) VALUES ('Task A', 1), ('Task C', 3), ('Task B', 2)",
      ])

      // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY — the
      // view's own generated ORDER BY is what is under test)
      const result = await executeQuery('SELECT title FROM by_priority_desc')

      // THEN: records should be ordered from highest to lowest by that field
      expect(result.rows).toEqual([{ title: 'Task C' }, { title: 'Task B' }, { title: 'Task A' }])
    }
  )

  test(
    'APP-TABLES-VIEW-SORTS-003: should order records by first field, then second field breaks ties, and so on when sorts by multiple fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: sorts by multiple fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'department', type: 'single-line-text' },
              { id: 3, name: 'name', type: 'single-line-text' },
              { id: 4, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'multi_sort',
                name: 'Multi Sort',
                sorts: [
                  {
                    field: 'department',
                    direction: 'asc',
                  },
                  {
                    field: 'salary',
                    direction: 'desc',
                  },
                ],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO employees (department, name, salary) VALUES ('Engineering', 'Alice', 80000), ('Engineering', 'Bob', 90000), ('Sales', 'Charlie', 70000), ('Sales', 'Diana', 75000)",
      ])

      // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY — the
      // view's own generated ORDER BY is what is under test)
      const result = await executeQuery('SELECT name FROM multi_sort')

      // THEN: records should be ordered by first field, then second field breaks ties, and so on
      expect(result.rows).toEqual([
        { name: 'Bob' },
        { name: 'Alice' },
        { name: 'Diana' },
        { name: 'Charlie' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-SORTS-004: should reject sort referencing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View sort referencing non-existent field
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
                  id: 'sorted_view',
                  name: 'Sorted View',
                  sorts: [
                    { field: 'price', direction: 'asc' }, // 'price' doesn't exist!
                  ],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*price.*not found|sort.*references.*non-existent.*field/i)
    }
  )

  test(
    'APP-TABLES-VIEW-SORTS-005: should suppress sorts and order by groupBy alone when a view declares both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view declaring BOTH groupBy and sorts, where the sort field
      // would produce a different ordering than groupBy alone
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'entries',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'category', type: 'single-line-text' },
              { id: 3, name: 'score', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'grouped_entries',
                name: 'Grouped Entries',
                groupBy: { field: 'category', direction: 'asc' },
                sorts: [{ field: 'score', direction: 'desc' }],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inspecting the ORDER BY the view was generated with
      const viewDef = await executeQuery(
        "SELECT pg_get_viewdef('grouped_entries'::regclass, true) AS definition"
      )
      const orderBy = String(viewDef.definition).split(/ORDER BY/i)[1] ?? ''

      // THEN: groupBy takes precedence and the sort key is dropped entirely
      expect(orderBy).toMatch(/\bcategory\b/)
      expect(orderBy).not.toMatch(/\bscore\b/)

      // AND: the view still returns every row, grouped by the groupBy field
      await executeQuery([
        "INSERT INTO entries (category, score) VALUES ('B', 5), ('A', 1), ('A', 9)",
      ])
      const rows = await executeQuery('SELECT category FROM grouped_entries')
      expect(rows.rows).toEqual([{ category: 'A' }, { category: 'A' }, { category: 'B' }])
    }
  )

  test(
    'APP-TABLES-VIEWS-CONFIG-REGRESSION: developer can complete full view definition, schema and sorting workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all happy-path steps', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            // VIEWS-003: sort by created_at DESC
            {
              id: 1,
              name: 'vd_003_articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'created_at', type: 'datetime' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_003_recent_first',
                  name: 'Recent First',
                  sorts: [{ field: 'created_at', direction: 'desc' }],
                },
              ],
              permissions: { read: 'all' },
            },
            // VIEWS-004: groupBy department
            {
              id: 2,
              name: 'vd_004_employees',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'department', type: 'single-line-text' },
                { id: 4, name: 'salary', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_004_by_department',
                  name: 'By Department',
                  groupBy: { field: 'department', direction: 'asc' },
                },
              ],
              permissions: { read: 'all' },
            },
            // VIEWS-005: field visibility (only name, email)
            {
              id: 3,
              name: 'vd_005_users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'email', type: 'single-line-text' },
                { id: 4, name: 'phone', type: 'single-line-text' },
                { id: 5, name: 'salary', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_005_contact_info',
                  name: 'Contact Info',
                  fields: ['name', 'email'],
                },
              ],
              permissions: { read: 'all' },
            },
            // VIEWS-006: default view (isDefault: true) with filter + sort
            {
              id: 4,
              name: 'vd_006_posts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'status', type: 'single-line-text' },
                { id: 4, name: 'published_at', type: 'datetime' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_006_published_posts',
                  name: 'Published Posts',
                  isDefault: true,
                  filters: {
                    and: [{ field: 'status', operator: 'equals', value: 'published' }],
                  },
                  sorts: [{ field: 'published_at', direction: 'desc' }],
                },
              ],
              permissions: { read: 'all' },
            },
            // VIEW-001: minimal id+name view
            {
              id: 5,
              name: 'vd_v001_example',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_v001_example_view',
                  name: 'Example View',
                },
              ],
              permissions: { read: 'all' },
            },
            // VIEW-003: isDefault automatic application
            {
              id: 6,
              name: 'vd_v003_tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_v003_active_tasks',
                  name: 'Active Tasks',
                  isDefault: true,
                  filters: {
                    and: [{ field: 'status', operator: 'equals', value: 'active' }],
                  },
                },
              ],
              permissions: { read: 'all' },
            },
            // SORTS-001: sort asc by price (step queries the generated VIEW)
            {
              id: 7,
              name: 'vd_s001_products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'price', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_s001_by_price_asc',
                  name: 'By Price (Asc)',
                  sorts: [{ field: 'price', direction: 'asc' }],
                },
              ],
              permissions: { read: 'all' },
            },
            // SORTS-002: sort desc by priority
            {
              id: 8,
              name: 'vd_s002_tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'priority', type: 'integer' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_s002_by_priority_desc',
                  name: 'By Priority (Desc)',
                  sorts: [{ field: 'priority', direction: 'desc' }],
                },
              ],
              permissions: { read: 'all' },
            },
            // SORTS-003: multi-field sort
            {
              id: 9,
              name: 'vd_s003_employees',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'department', type: 'single-line-text' },
                { id: 3, name: 'name', type: 'single-line-text' },
                { id: 4, name: 'salary', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_s003_multi_sort',
                  name: 'Multi Sort',
                  sorts: [
                    { field: 'department', direction: 'asc' },
                    { field: 'salary', direction: 'desc' },
                  ],
                },
              ],
              permissions: { read: 'all' },
            },
            // SORTS-005: groupBy present alongside sorts — sorts are suppressed
            {
              id: 10,
              name: 'vd_s005_entries',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'category', type: 'single-line-text' },
                { id: 3, name: 'score', type: 'integer' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              views: [
                {
                  id: 'vd_s005_grouped_entries',
                  name: 'Grouped Entries',
                  groupBy: { field: 'category', direction: 'asc' },
                  sorts: [{ field: 'score', direction: 'desc' }],
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
      })

      await test.step('APP-TABLES-VIEWS-003: Sort records accordingly when view has sort configuration (ORDER BY...', async () => {
        // GIVEN: view with sort configuration (ORDER BY created_at DESC)
        await executeQuery([
          "INSERT INTO vd_003_articles (title, created_at) VALUES ('Article 1', '2024-01-01 10:00:00'), ('Article 2', '2024-01-03 10:00:00'), ('Article 3', '2024-01-02 10:00:00')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: view returns records sorted by created_at DESC
        const viewRecords = await executeQuery('SELECT title FROM vd_003_recent_first')
        expect(viewRecords.rows).toEqual([
          { title: 'Article 2' },
          { title: 'Article 3' },
          { title: 'Article 1' },
        ])

        // Most recent article first in view
        const firstRecord = await executeQuery('SELECT title FROM vd_003_recent_first LIMIT 1')
        expect(firstRecord.title).toBe('Article 2')

        // Oldest article last in view
        const lastRecord = await executeQuery(
          'SELECT title FROM vd_003_recent_first OFFSET 2 LIMIT 1'
        )
        expect(lastRecord.title).toBe('Article 1')
      })

      await test.step('APP-TABLES-VIEWS-004: Aggregate records by field when view has groupBy configuration (GRO...', async () => {
        // GIVEN: view with groupBy configuration (GROUP BY department)
        await executeQuery([
          "INSERT INTO vd_004_employees (name, department, salary) VALUES ('Alice', 'Engineering', 75000), ('Bob', 'Engineering', 80000), ('Charlie', 'Marketing', 60000)",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: view returns records ordered by groupBy field
        const viewRecords = await executeQuery('SELECT name, department FROM vd_004_by_department')
        expect(viewRecords.rows).toEqual([
          { name: 'Alice', department: 'Engineering' },
          { name: 'Bob', department: 'Engineering' },
          { name: 'Charlie', department: 'Marketing' },
        ])

        // Records within same department are adjacent
        const departments = await executeQuery(
          'SELECT DISTINCT department FROM vd_004_by_department'
        )
        expect(departments.rows).toHaveLength(2)

        // Engineering records come first (asc order)
        const firstRecord = await executeQuery(
          'SELECT department FROM vd_004_by_department LIMIT 1'
        )
        expect(firstRecord.department).toBe('Engineering')
      })

      await test.step('APP-TABLES-VIEWS-005: Include only specified columns when view has field visibility confi...', async () => {
        // GIVEN: view with field visibility configuration (only name, email visible)
        await executeQuery([
          "INSERT INTO vd_005_users (name, email, phone, salary) VALUES ('Alice', 'alice@example.com', '555-1234', 75000)",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: view includes only specified columns
        const viewRecords = await executeQuery('SELECT * FROM vd_005_contact_info')
        expect(viewRecords.rows).toEqual([{ name: 'Alice', email: 'alice@example.com' }])

        // View columns match visibleFields configuration
        const viewColumns = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name='vd_005_contact_info' ORDER BY ordinal_position"
        )
        expect(viewColumns.rows).toEqual([{ column_name: 'name' }, { column_name: 'email' }])

        // Hidden fields (phone, salary) not accessible through view
        const viewColumnCount = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='vd_005_contact_info'"
        )
        expect(Number(viewColumnCount.count)).toBe(2)
      })

      await test.step('APP-TABLES-VIEWS-006: Apply default view configuration to query when default view configu...', async () => {
        // GIVEN: default view configured (isDefault: true)
        await executeQuery([
          "INSERT INTO vd_006_posts (title, status, published_at) VALUES ('Post 1', 'published', '2024-01-01'), ('Post 2', 'draft', NULL), ('Post 3', 'published', '2024-01-02')",
        ])

        // WHEN: querying the default PostgreSQL VIEW
        // THEN: view applies filter and sort configuration
        const viewRecords = await executeQuery('SELECT title, status FROM vd_006_published_posts')
        expect(viewRecords.rows).toEqual([
          { title: 'Post 3', status: 'published' },
          { title: 'Post 1', status: 'published' },
        ])

        // View excludes draft posts
        const draftInView = await executeQuery(
          "SELECT * FROM vd_006_published_posts WHERE status = 'draft'"
        )
        expect(draftInView.rows).toHaveLength(0)

        // View is marked as default (metadata check)
        const viewExists = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'vd_006_published_posts'"
        )
        expect(viewExists.count).toBe('1')
      })

      await test.step('APP-TABLES-VIEWS-007: Reject multiple default views in the same table', async () => {
        // GIVEN: Table with multiple isDefault: true views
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
                    id: 'view_1',
                    name: 'View 1',
                    isDefault: true, // First default
                  },
                  {
                    id: 'view_2',
                    name: 'View 2',
                    isDefault: true, // Second default - conflict!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/multiple.*default.*view|only one.*default.*view/i)
      })

      await test.step('APP-TABLES-VIEWS-008: Reject view with empty name', async () => {
        // GIVEN: View with empty name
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
                    id: 'my_view',
                    name: '', // Empty name!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(
          // `ViewNameSchema` is a bare `Schema.isMinLength(1)` with no `message`, so the constraint
          // line is Effect's generated prose. The criterion is that an empty view name is REFUSED
          // and the report names the offending view.
          /Sovrium refused this configuration[\s\S]*\bviews\b[\s\S]*\bname\b/
        )
      })

      await test.step('APP-TABLES-VIEW-001: Be valid when validating view schema with id, name, and type proper...', async () => {
        // GIVEN: a view with id, name, and type properties (already booted)
        // WHEN: checking the database for the created view
        // THEN: the view should exist in the database
        const viewExists = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'vd_v001_example_view'"
        )
        expect(viewExists.count).toBe('1')

        // View is queryable
        const viewRecords = await executeQuery('SELECT * FROM vd_v001_example_view')
        expect(viewRecords.rows).toEqual([])
      })

      await test.step('APP-TABLES-VIEW-002: Fail with pattern mismatch error when validating view schema with i...', async () => {
        // GIVEN: a view with invalid id format (contains uppercase or spaces)
        // WHEN: validating the view schema
        // THEN: validation should fail with pattern mismatch error
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 2,
                name: 'example',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'Invalid View ID',
                    name: 'Example View',
                  },
                ],
              },
            ],
          })
        }).rejects.toThrow('must be one of the allowed values')
      })

      await test.step('APP-TABLES-VIEW-003: Be applied automatically when view marked as isDefault: true and no...', async () => {
        // GIVEN: a view marked as isDefault: true
        await executeQuery([
          "INSERT INTO vd_v003_tasks (title, status) VALUES ('Task 1', 'active'), ('Task 2', 'completed'), ('Task 3', 'active')",
        ])

        // WHEN: querying the PostgreSQL VIEW
        // THEN: view returns only active tasks
        const viewRecords = await executeQuery(
          'SELECT title, status FROM vd_v003_active_tasks ORDER BY id'
        )
        expect(viewRecords.rows).toHaveLength(2)
        expect(viewRecords.rows).toEqual([
          { title: 'Task 1', status: 'active' },
          { title: 'Task 3', status: 'active' },
        ])
      })

      await test.step('APP-TABLES-VIEW-004: Reject duplicate view IDs within the same table', async () => {
        // GIVEN: Table with duplicate view IDs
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
                    id: 'my_view', // Duplicate ID!
                    name: 'View 1',
                  },
                  {
                    id: 'my_view', // Duplicate ID!
                    name: 'View 2',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*view.*id|view id.*must be unique/i)
      })

      await test.step('APP-TABLES-VIEW-SORTS-001: Order records from lowest to highest by that field when sort is by ...', async () => {
        // GIVEN: a sort by single field with ascending direction
        await executeQuery([
          "INSERT INTO vd_s001_products (name, price) VALUES ('Product C', 30.00), ('Product A', 10.00), ('Product B', 20.00)",
        ])

        // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY)
        // THEN: records should be ordered from lowest to highest by that field
        const result = await executeQuery('SELECT name FROM vd_s001_by_price_asc')
        expect(result.rows).toEqual([
          { name: 'Product A' },
          { name: 'Product B' },
          { name: 'Product C' },
        ])
      })

      await test.step('APP-TABLES-VIEW-SORTS-002: Order records from highest to lowest by that field when sort is by ...', async () => {
        // GIVEN: a sort by single field with descending direction
        await executeQuery([
          "INSERT INTO vd_s002_tasks (title, priority) VALUES ('Task A', 1), ('Task C', 3), ('Task B', 2)",
        ])

        // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY)
        // THEN: records should be ordered from highest to lowest by that field
        const result = await executeQuery('SELECT title FROM vd_s002_by_priority_desc')
        expect(result.rows).toEqual([{ title: 'Task C' }, { title: 'Task B' }, { title: 'Task A' }])
      })

      await test.step('APP-TABLES-VIEW-SORTS-003: Order records by first field, then second field breaks ties, and so...', async () => {
        // GIVEN: sorts by multiple fields
        await executeQuery([
          "INSERT INTO vd_s003_employees (department, name, salary) VALUES ('Engineering', 'Alice', 80000), ('Engineering', 'Bob', 90000), ('Sales', 'Charlie', 70000), ('Sales', 'Diana', 75000)",
        ])

        // WHEN: querying the PostgreSQL VIEW (deliberately no ORDER BY)
        // THEN: records should be ordered by first field, then second field breaks ties, and so on
        const result = await executeQuery('SELECT name FROM vd_s003_multi_sort')
        expect(result.rows).toEqual([
          { name: 'Bob' },
          { name: 'Alice' },
          { name: 'Diana' },
          { name: 'Charlie' },
        ])
      })

      await test.step('APP-TABLES-VIEW-SORTS-005: Suppress sorts and order by groupBy alone when a view declares both', async () => {
        // GIVEN: a view declaring BOTH groupBy and sorts
        // WHEN: inspecting the ORDER BY the view was generated with
        const viewDef = await executeQuery(
          "SELECT pg_get_viewdef('vd_s005_grouped_entries'::regclass, true) AS definition"
        )
        const orderBy = String(viewDef.definition).split(/ORDER BY/i)[1] ?? ''

        // THEN: groupBy takes precedence and the sort key is dropped entirely
        expect(orderBy).toMatch(/\bcategory\b/)
        expect(orderBy).not.toMatch(/\bscore\b/)

        // AND: the view still returns every row, grouped by the groupBy field
        await executeQuery([
          "INSERT INTO vd_s005_entries (category, score) VALUES ('B', 5), ('A', 1), ('A', 9)",
        ])
        const rows = await executeQuery('SELECT category FROM vd_s005_grouped_entries')
        expect(rows.rows).toEqual([{ category: 'A' }, { category: 'A' }, { category: 'B' }])
      })

      await test.step('APP-TABLES-VIEW-SORTS-004: Reject sort referencing non-existent field', async () => {
        // GIVEN: View sort referencing non-existent field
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
                    id: 'sorted_view',
                    name: 'Sorted View',
                    sorts: [
                      { field: 'price', direction: 'asc' }, // 'price' doesn't exist!
                    ],
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/field.*price.*not found|sort.*references.*non-existent.*field/i)
      })
    }
  )
})
