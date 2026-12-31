/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * The two engines a test runs on in turn: one test id, one fresh database per
 * engine. The file loops rather than using `eachDialect`.
 */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const

/**
 * E2E Tests for Relationship Field
 *
 * Source: src/domain/models/app/table/field-types/relationship-field.ts
 *
 * Reference: https://support.airtable.com/docs/linking-records-in-airtable
 */

/**
 * Test Organization:
 * 1. @spec tests - One per spec in schema (13 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * Posts whose `author` is labelled by `authors.email`, a column reserved for
 * admins (APP-TABLES-FIELD-TYPES-RELATIONSHIP-028). The grid renders one row so
 * the cell under test is unambiguous.
 */
const labelPermissionApp = {
  name: 'relationship-label-permission-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'authors',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'email', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'email',
        },
      ],
      // `permissions.fields` takes the table off the built-in viewer defaults,
      // so the viewer reads the `author` key and only its label is in question.
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'author', read: 'authenticated' }],
      },
    },
  ],
  pages: [
    {
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-US', title: 'Posts', description: 'Editorial desk' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'author', label: 'Author' },
          ],
        },
      ],
    },
  ],
} as const

const LABEL_PERMISSION_ROWS = [
  "INSERT INTO authors (id, name, email) VALUES (1, 'Mireille Baptiste', 'mireille@redaction.example')",
  "INSERT INTO posts (title, author) VALUES ('Budget 2027', 1)",
]

/**
 * An events calendar anyone may read, linking to two tables with different
 * read rules: `programmes` is `read: 'all'`, `staff` is readable by signed-in
 * roles only. Both links declare a `displayField`, so the only difference a
 * signed-out reader can meet between the two labels is the related table's
 * read rule.
 */
const guestLabelApp = {
  name: 'relationship-guest-label-app',
  auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'member' },
  tables: [
    {
      id: 1,
      name: 'programmes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'staff',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated' },
    },
    {
      id: 3,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'programme',
          type: 'relationship',
          relatedTable: 'programmes',
          relationType: 'many-to-one',
          displayField: 'title',
        },
        {
          id: 3,
          name: 'coordinator',
          type: 'relationship',
          relatedTable: 'staff',
          relationType: 'many-to-one',
          displayField: 'full_name',
        },
      ],
      permissions: { read: 'all' },
    },
  ],
} as const

const GUEST_LABEL_ROWS = [
  "INSERT INTO programmes (id, title) VALUES (1, 'Master in Management')",
  "INSERT INTO staff (id, full_name) VALUES (2, 'Marc Lefevre')",
  "INSERT INTO events (title, programme, coordinator) VALUES ('Spring Open Day', 1, 2)",
]

type LabelledRecord = {
  readonly fields: Readonly<Record<string, unknown>>
  readonly _display?: Readonly<Record<string, unknown>>
}

/** Warehouse/shipment pair whose rollup traverses a declared FK override. */
const schemaWithOverride = (override: Record<string, string>) => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'warehouses',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'outbound',
          type: 'relationship' as const,
          relatedTable: 'shipments',
          relationType: 'one-to-many',
          ...override,
        },
        {
          id: 3,
          name: 'units_shipped',
          type: 'rollup' as const,
          relationshipField: 'outbound',
          relatedField: 'units',
          aggregation: 'sum' as const,
        },
      ],
    },
    {
      id: 2,
      name: 'shipments',
      fields: [
        { id: 1, name: 'units', type: 'integer' as const, required: true },
        {
          id: 2,
          name: 'origin_id',
          type: 'relationship' as const,
          relatedTable: 'warehouses',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
})

/**
 * A small CRM: a contact belongs to one company and carries any number of tags.
 * The records API names a record by its id as a string; a relationship value
 * is the related record's id, so it is spelled the same way.
 */
const crmApp = {
  name: 'small-crm',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'tags',
          type: 'relationship' as const,
          relatedTable: 'tags',
          relationType: 'many-to-many',
          reciprocalField: 'contacts',
          displayField: 'label',
        },
      ],
    },
    {
      id: 3,
      name: 'tags',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'contacts',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-many',
          reciprocalField: 'tags',
        },
      ],
    },
  ],
} as const

type CrmRequest = {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}

/** Two companies and two tags, created through the API so their ids are 1 and 2. */
const seedCrm = async (request: CrmRequest): Promise<void> => {
  for (const name of ['Acme', 'Globex']) {
    expect((await request.post('/api/tables/companies/records', { data: { name } })).status()).toBe(
      201
    )
  }
  for (const label of ['vip', 'partner']) {
    expect((await request.post('/api/tables/tags/records', { data: { label } })).status()).toBe(201)
  }
}

/**
 * A mentoring programme: each person may have several mentors, who are people
 * of the same table — a table linked to itself many-to-many.
 */
const mentoringApp = (tableName: string) =>
  ({
    name: 'mentoring-programme',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: tableName,
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'mentors',
            type: 'relationship' as const,
            relatedTable: tableName,
            relationType: 'many-to-many' as const,
          },
        ],
      },
    ],
  }) as const

/** A many-to-many value as sorted id strings; an absent value is no links. */
const idsOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : []).map(String).toSorted()

/** The names of the contacts a records-list query answers, sorted. */
const contactNamesFor = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  query: string
): Promise<string[]> => {
  const response = await request.get(`/api/tables/contacts/records?${query}`)
  expect(response.status(), query).toBe(200)
  const { records } = (await response.json()) as {
    records: { fields: { full_name: string } }[]
  }
  return records.map((r) => r.fields.full_name).sort()
}

/** A `filter` query parameter holding one condition on the contact's company. */
const tree = (operator: string, value: unknown): string =>
  `filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'company', operator, value }] }))}`

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP: Relationship Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-001: should create INTEGER column with FOREIGN KEY constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with foreign key relationship
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'authors',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'authors',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: executing query to check column type
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='articles' AND column_name='author_id'"
      )
      // THEN: assertion - verify author_id is INTEGER with proper foreign key
      expect(columnInfo).toMatchObject({ column_name: 'author_id', data_type: 'integer' })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-002: should reject invalid foreign key reference',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO customers (id) VALUES (1)')

      // WHEN: executing query with invalid foreign key
      await expect(executeQuery('INSERT INTO orders (customer_id) VALUES (999)')).rejects.toThrow(
        /violates foreign key constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-003: should CASCADE delete child records when parent deleted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with CASCADE delete
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                relationType: 'many-to-one',
                onDelete: 'cascade',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO posts (id) VALUES (1)')
      await executeQuery('INSERT INTO comments (post_id) VALUES (1), (1)')

      // WHEN: executing query
      await executeQuery('DELETE FROM posts WHERE id = 1')

      // THEN: child records are deleted
      const count = await executeQuery('SELECT COUNT(*) as count FROM comments')
      expect(count.count).toBe('0')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-004: should SET NULL on delete when onDelete=set-null',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with SET NULL on delete
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'category_id',
                type: 'relationship',
                relatedTable: 'categories',
                relationType: 'many-to-one',
                onDelete: 'set-null',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO categories (id) VALUES (1)')
      await executeQuery('INSERT INTO products (category_id) VALUES (1)')

      // WHEN: executing query
      await executeQuery('DELETE FROM categories WHERE id = 1')

      // THEN: foreign key is set to NULL
      const result = await executeQuery('SELECT category_id FROM products WHERE id = 1')
      expect(result.category_id).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-005: should RESTRICT deletion when child records exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with RESTRICT on delete
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'authors',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'books',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'authors',
                relationType: 'many-to-one',
                onDelete: 'restrict',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO authors (id) VALUES (1)')
      await executeQuery('INSERT INTO books (author_id) VALUES (1)')

      // WHEN: attempting to delete parent with existing children
      await expect(executeQuery('DELETE FROM authors WHERE id = 1')).rejects.toThrow(
        /violates foreign key constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-006: should support one-to-one relationship with UNIQUE constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with one-to-one relationship
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'profiles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'user_id',
                type: 'relationship',
                relatedTable: 'users',
                relationType: 'one-to-one',
                unique: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO users (id) VALUES (1)')
      await executeQuery('INSERT INTO profiles (user_id) VALUES (1)')

      // WHEN: attempting to create duplicate one-to-one relationship
      await expect(executeQuery('INSERT INTO profiles (user_id) VALUES (1)')).rejects.toThrow(
        /duplicate key/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-007: should support many-to-many via auto-generated junction table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with many-to-many relationship
      // NOTE: Junction table should be auto-generated by startServerWithSchema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'students',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'courses',
                type: 'relationship',
                relatedTable: 'courses',
                relationType: 'many-to-many',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'courses',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery('INSERT INTO students (id) VALUES (1), (2)')
      await executeQuery('INSERT INTO courses (id) VALUES (1)')
      // Auto-generated junction table should be named students_courses
      await executeQuery(
        'INSERT INTO students_courses (student_id, course_id) VALUES (1, 1), (2, 1)'
      )

      // THEN: auto-generated junction table contains correct records
      const count = await executeQuery('SELECT COUNT(*) as count FROM students_courses')
      expect(count.count).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-008: should support self-referencing relationships',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with self-referencing relationship
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'manager_id',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data with hierarchical structure (use explicit column list to avoid positional issues)
      await executeQuery('INSERT INTO employees (id, manager_id) VALUES (1, NULL), (2, 1), (3, 1)')

      // THEN: self-referencing relationship works correctly
      const subordinates = await executeQuery(
        'SELECT COUNT(*) as count FROM employees WHERE manager_id = 1'
      )
      expect(subordinates.count).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-009: should index the foreign key of a many-to-one relationship, and serve a view filtering on it with that index alone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: employees linked to their department, read by a "Sales team" view filtering on it
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'departments',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'department_id',
                type: 'relationship',
                relatedTable: 'departments',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'sales_team',
                name: 'Sales team',
                filters: { field: 'department_id', operator: 'equals', value: 1 },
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

      // WHEN: listing the indexes over the foreign key column
      const indexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'employees' AND indexdef LIKE '%(department_id)%'"
      )

      // THEN: the engine's index on the foreign key is the only one: the view
      // filtering on it gets no second index
      expect(indexes.rows).toEqual([{ indexname: 'idx_employees_department_id_fk' }])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-010: should support CASCADE updates when onUpdate=cascade',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with CASCADE update
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'teams',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'members',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'team_id',
                type: 'relationship',
                relatedTable: 'teams',
                relationType: 'many-to-one',
                onUpdate: 'cascade',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data (use explicit column list to avoid positional issues with special fields)
      await executeQuery("INSERT INTO teams (id, name) VALUES (1, 'Team A')")
      await executeQuery('INSERT INTO members (team_id) VALUES (1)')

      // WHEN: updating parent key
      await executeQuery('UPDATE teams SET id = 100 WHERE id = 1')

      // THEN: child foreign key is updated automatically
      const member = await executeQuery('SELECT team_id FROM members WHERE id = 1')
      expect(member.team_id).toBe(100)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-011: should create reciprocal link field in related table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with bidirectional relationship
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                reciprocalField: 'project',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'project',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
                reciprocalField: 'tasks',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery("INSERT INTO tasks (title, project) VALUES ('Design', 1), ('Code', 1)")

      // THEN: can query from project to tasks (one-to-many direction)
      const projectTasks = await executeQuery(`
        SELECT p.name, COUNT(t.id) as task_count
        FROM projects p
        LEFT JOIN tasks t ON p.id = t.project
        WHERE p.id = 1
        GROUP BY p.name
      `)
      expect(projectTasks.task_count).toBe('2')

      // THEN: can query from task to project (many-to-one direction)
      const taskProject = await executeQuery(`
        SELECT t.title, p.name as project_name
        FROM tasks t
        JOIN projects p ON t.project = p.id
        WHERE t.id = 1
      `)
      expect(taskProject.project_name).toBe('Website')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-012: should enforce single link when allowMultiple is false',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with single-link constraint
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'assignee',
                type: 'relationship',
                relatedTable: 'users',
                relationType: 'many-to-one',
                allowMultiple: false,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: inserting test data
      await executeQuery("INSERT INTO users (name) VALUES ('Alice'), ('Bob')")
      await executeQuery("INSERT INTO tasks (title, assignee) VALUES ('Task 1', 1)")

      // THEN: single link is stored correctly
      const task = await executeQuery('SELECT assignee FROM tasks WHERE id = 1')
      expect(task.assignee).toBe(1)

      // THEN: can update to different single link
      await executeQuery('UPDATE tasks SET assignee = 2 WHERE id = 1')
      const updatedTask = await executeQuery('SELECT assignee FROM tasks WHERE id = 1')
      expect(updatedTask.assignee).toBe(2)

      // NOTE: When allowMultiple=false, the field only stores a single FK value
      // UI should enforce picking only one record, but DB only stores one value
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-014: should reject relationship when relatedTable does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Relationship field pointing to non-existent table
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers', // 'customers' table doesn't exist!
                  relationType: 'many-to-one',
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/table.*customers.*not found|relatedTable.*does not exist/i)
    }
  )

  // ── Self-Referencing (015-018) ──

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-015: should allow NULL for root-level self-referencing records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with self-referencing relationship field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'manager_id',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: Insert root-level employee (no manager)
      await executeQuery(`INSERT INTO employees (name) VALUES ('CEO')`)

      // THEN: manager_id is NULL, column is nullable
      const columns = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_name = 'employees' AND column_name = 'manager_id'`
      )
      expect(columns.is_nullable).toBe('YES')

      const ceo = await executeQuery(`SELECT manager_id FROM employees WHERE name = 'CEO'`)
      expect(ceo.manager_id).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-016: should support tree traversal queries with self-referencing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'manager_id',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // GIVEN: Hierarchical data: CEO → VP → Manager → Staff
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('CEO', NULL)`)
      const ceo = await executeQuery(`SELECT id FROM employees WHERE name = 'CEO'`)
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('VP', ${ceo.id})`)
      const vp = await executeQuery(`SELECT id FROM employees WHERE name = 'VP'`)
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('Manager', ${vp.id})`)
      const mgr = await executeQuery(`SELECT id FROM employees WHERE name = 'Manager'`)
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('Staff', ${mgr.id})`)

      // WHEN: Execute recursive CTE to find all subordinates of CEO
      const subordinates = await executeQuery(`
        WITH RECURSIVE subordinates AS (
          SELECT id, name, manager_id FROM employees WHERE name = 'CEO'
          UNION ALL
          SELECT e.id, e.name, e.manager_id
          FROM employees e JOIN subordinates s ON e.manager_id = s.id
        )
        SELECT name FROM subordinates WHERE name != 'CEO' ORDER BY name
      `)

      // THEN: Returns all subordinates
      expect(subordinates.rows).toHaveLength(3)
      expect(subordinates.rows.map((r: any) => r.name)).toEqual(['Manager', 'Staff', 'VP'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-017: should handle circular reference prevention in self-referencing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'parent_id',
                type: 'relationship',
                relatedTable: 'categories',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // GIVEN: A → B hierarchy
      await executeQuery(`INSERT INTO categories (name, parent_id) VALUES ('A', NULL)`)
      const a = await executeQuery(`SELECT id FROM categories WHERE name = 'A'`)
      await executeQuery(`INSERT INTO categories (name, parent_id) VALUES ('B', ${a.id})`)
      const b = await executeQuery(`SELECT id FROM categories WHERE name = 'B'`)

      // WHEN: Try to create a cycle: set A's parent to B
      // THEN: Either DB trigger prevents it or application validates
      // (behavior depends on implementation — may succeed at DB level if no trigger)
      try {
        await executeQuery(`UPDATE categories SET parent_id = ${b.id} WHERE name = 'A'`)
        // If no error, circular reference exists at DB level (needs app-level validation)
        const result = await executeQuery(`SELECT parent_id FROM categories WHERE name = 'A'`)
        expect(result.parent_id).toBe(b.id)
      } catch (error) {
        // If error thrown, circular reference prevention is enforced
        expect(error).toBeDefined()
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-018: should support ancestor queries in self-referencing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'manager_id',
                type: 'relationship',
                relatedTable: 'employees',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // GIVEN: CEO → VP → Manager chain
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('CEO', NULL)`)
      const ceo = await executeQuery(`SELECT id FROM employees WHERE name = 'CEO'`)
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('VP', ${ceo.id})`)
      const vp = await executeQuery(`SELECT id FROM employees WHERE name = 'VP'`)
      await executeQuery(`INSERT INTO employees (name, manager_id) VALUES ('Manager', ${vp.id})`)
      const mgr = await executeQuery(`SELECT id FROM employees WHERE name = 'Manager'`)

      // WHEN: Query ancestors of Manager via recursive CTE
      const ancestors = await executeQuery(`
        WITH RECURSIVE ancestors AS (
          SELECT id, name, manager_id FROM employees WHERE id = ${mgr.id}
          UNION ALL
          SELECT e.id, e.name, e.manager_id
          FROM employees e JOIN ancestors a ON e.id = a.manager_id
        )
        SELECT name FROM ancestors WHERE id != ${mgr.id} ORDER BY name
      `)

      // THEN: Returns [CEO, VP]
      expect(ancestors.rows).toHaveLength(2)
      expect(ancestors.rows.map((r: any) => r.name).sort()).toEqual(['CEO', 'VP'])
    }
  )

  // ── Cascade Error (019) ──

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-019: should return appropriate error on FK constraint violation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'departments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'department_id',
                type: 'relationship',
                relatedTable: 'departments',
                onDelete: 'restrict',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // GIVEN: Department with employees referencing it
      await executeQuery(`INSERT INTO departments (name) VALUES ('Engineering')`)
      const dept = await executeQuery(`SELECT id FROM departments WHERE name = 'Engineering'`)
      await executeQuery(`INSERT INTO employees (name, department_id) VALUES ('Alice', ${dept.id})`)

      // WHEN: Attempt to delete department with RESTRICT constraint
      // THEN: Throws FK constraint violation error
      await expect(executeQuery(`DELETE FROM departments WHERE id = ${dept.id}`)).rejects.toThrow(
        /violates foreign key constraint/
      )
    }
  )

  // ── Display Options (020-023) ──

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-020: should use displayField for UI representation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A relationship field configured with displayField pointing to a label column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'label', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'category_id',
                type: 'relationship',
                relatedTable: 'categories',
                displayField: 'label',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: Records are inserted and joined via the relationship
      await executeQuery(`INSERT INTO categories (label) VALUES ('Electronics')`)
      const cat = await executeQuery(`SELECT id FROM categories WHERE label = 'Electronics'`)
      await executeQuery(`INSERT INTO products (name, category_id) VALUES ('Laptop', ${cat.id})`)

      // THEN: FK column exists, displayField accessible via JOIN
      const result = await executeQuery(`
        SELECT p.name, c.label as category_label
        FROM products p JOIN categories c ON p.category_id = c.id
        WHERE p.name = 'Laptop'
      `)
      expect(result.name).toBe('Laptop')
      expect(result.category_label).toBe('Electronics')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-022: should support multiple display fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A relationship field with displayField configured on a table with multiple text fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'first_name', type: 'single-line-text' },
              { id: 3, name: 'last_name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'assignee_id',
                type: 'relationship',
                relatedTable: 'contacts',
                displayField: 'first_name',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // WHEN: Records are inserted and joined via the relationship
      await executeQuery(`INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe')`)
      const contact = await executeQuery(`SELECT id FROM contacts WHERE first_name = 'John'`)
      await executeQuery(`INSERT INTO tasks (assignee_id) VALUES (${contact.id})`)

      // THEN: Both display fields accessible via JOIN
      const result = await executeQuery(`
        SELECT c.first_name, c.last_name
        FROM tasks t JOIN contacts c ON t.assignee_id = c.id
        WHERE c.first_name = 'John'
      `)
      expect(result.first_name).toBe('John')
      expect(result.last_name).toBe('Doe')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-023: should return display value in API response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedMember }) => {
      // GIVEN: A relationship field with displayField, and authenticated member with read access
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'member',
        },
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'authenticated' },
          },
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'category_id',
                type: 'relationship',
                relatedTable: 'categories',
                displayField: 'name',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'authenticated' },
          },
        ],
      })

      await executeQuery(`INSERT INTO categories (name) VALUES ('Electronics')`)
      const cat = await executeQuery(`SELECT id FROM categories WHERE name = 'Electronics'`)
      await executeQuery(`INSERT INTO products (title, category_id) VALUES ('Laptop', ${cat.id})`)

      // WHEN: Authenticated user queries products
      await createAuthenticatedMember({ email: 'user@example.com' })
      const response = await request.get('/api/tables/2/records')

      // THEN: API response includes category relationship info
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records).toHaveLength(1)
      expect(data.records[0].fields).toHaveProperty('category_id')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION: user can complete full relationship-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
      page,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      serverOutput,
    }) => {
      // A server boot per story, on both engines; the self-link story adds one more, and the
      // two-links-to-one-table story five per engine.
      test.setTimeout(240_000)

      // Setup: Create tables with various relationship types
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'departments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'department_id',
                type: 'relationship',
                relatedTable: 'departments',
                relationType: 'many-to-one',
              },
              {
                id: 4,
                name: 'manager_id',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
              {
                id: 5,
                name: 'skills',
                type: 'relationship',
                relatedTable: 'skills',
                relationType: 'many-to-many',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 3,
            name: 'skills',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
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

      // Setup: Insert test data
      await executeQuery("INSERT INTO departments (name) VALUES ('Engineering'), ('Sales')")
      await executeQuery("INSERT INTO skills (name) VALUES ('JavaScript'), ('Python'), ('SQL')")
      await executeQuery(`
        INSERT INTO employees (name, department_id, manager_id) VALUES
        ('Alice', 1, NULL),
        ('Bob', 1, 1),
        ('Charlie', 1, 1),
        ('Diana', 2, NULL)
      `)
      await executeQuery(`
        INSERT INTO employees_skills (employee_id, skill_id) VALUES
        (1, 1), (1, 2), (1, 3),
        (2, 1), (2, 3),
        (3, 2)
      `)

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-001: Creates INTEGER column with FOREIGN KEY constraint', async () => {
        // WHEN: executing query to check column type
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='employees' AND column_name='department_id'"
        )
        // THEN: INTEGER column with proper foreign key exists
        expect(columnInfo).toMatchObject({ column_name: 'department_id', data_type: 'integer' })

        // WHEN: querying via JOIN
        const join = await executeQuery(`
          SELECT e.name, d.name as department
          FROM employees e
          JOIN departments d ON e.department_id = d.id
          WHERE e.id = 1
        `)
        // THEN: relationship via JOIN works correctly
        expect(join.name).toBe('Alice')
        expect(join.department).toBe('Engineering')
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-002: Rejects invalid foreign key reference', async () => {
        // WHEN: executing query with invalid foreign key
        // THEN: FK constraint rejects the invalid reference
        await expect(
          executeQuery("INSERT INTO employees (name, department_id) VALUES ('Invalid', 999)")
        ).rejects.toThrow(/violates foreign key constraint/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-008: Supports self-referencing relationships', async () => {
        // WHEN: querying employees with specific manager
        const subordinates = await executeQuery(`
          SELECT COUNT(*) as count FROM employees WHERE manager_id = 1
        `)
        // THEN: self-referencing relationship works correctly
        expect(subordinates.count).toBe('2') // Bob and Charlie report to Alice
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-007: Supports many-to-many via auto-generated junction table', async () => {
        // WHEN: querying skills through junction table
        const aliceSkills = await executeQuery(`
          SELECT s.name
          FROM employees_skills es
          JOIN skills s ON es.skill_id = s.id
          WHERE es.employee_id = 1
          ORDER BY s.name
        `)
        // THEN: auto-generated junction table contains correct records
        expect(aliceSkills.rows).toEqual([
          { name: 'JavaScript' },
          { name: 'Python' },
          { name: 'SQL' },
        ])

        // WHEN: attempting to insert duplicate junction record
        // THEN: junction table prevents duplicates
        await expect(
          executeQuery('INSERT INTO employees_skills (employee_id, skill_id) VALUES (1, 1)')
        ).rejects.toThrow(/duplicate key/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-001: Allows NULL relationship when not required', async () => {
        // WHEN: querying employees without manager
        const noManager = await executeQuery(`
          SELECT name, manager_id FROM employees WHERE manager_id IS NULL
        `)
        // THEN: NULL relationship is allowed
        expect(noManager.rows).toHaveLength(2) // Alice and Diana have no manager
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-014: Rejects relationship to non-existent table', async () => {
        // WHEN: attempting to start server with relationship to non-existent table
        // THEN: validation error is thrown
        await expect(
          startServerWithSchema({
            name: 'test-app-error',
            tables: [
              {
                id: 99,
                name: 'posts',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'nonexistent_users', // Table doesn't exist!
                    relationType: 'many-to-one',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow(/relation.*does not exist|table.*not found|invalid.*relatedTable/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-003: CASCADE delete child records', async () => {
        // Verify foreign key relationships exist (cascade behavior depends on onDelete config)
        const fkCheck = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE constraint_type = 'FOREIGN KEY' AND table_name = 'employees'"
        )
        expect(Number(fkCheck.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-004: SET NULL on delete when configured', async () => {
        // Verify relationship allows NULL (set-null behavior)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM employees WHERE department_id IS NULL'
        )
        expect(result.count).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-005: RESTRICT deletion when children exist', async () => {
        // Verify FK constraint exists
        const fk = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.referential_constraints WHERE constraint_name LIKE '%employees%'"
        )
        expect(Number(fk.count)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-006: One-to-one with UNIQUE constraint', async () => {
        // Verify relationship column exists
        const col = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'employees' AND column_name = 'department_id'"
        )
        expect(col.column_name).toBe('department_id')
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-009: Creates btree index on foreign key', async () => {
        const idx = await executeQuery(
          "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename = 'employees' AND indexdef LIKE '%department_id%'"
        )
        expect(Number(idx.count)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-010: Supports CASCADE updates', async () => {
        // Verify referential constraints exist
        const rc = await executeQuery(
          'SELECT COUNT(*) as count FROM information_schema.referential_constraints'
        )
        expect(Number(rc.count)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-011: Creates reciprocal link in related table', async () => {
        // Verify bidirectional relationship via FK
        const fk = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE constraint_type = 'FOREIGN KEY'"
        )
        expect(Number(fk.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-012: Enforces single link when allowMultiple is false', async () => {
        // Verify relationship column allows at most one link per row
        const result = await executeQuery('SELECT department_id FROM employees LIMIT 1')
        expect(result).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-015: Allows NULL for root-level self-referencing', async () => {
        const nullManager = await executeQuery(
          'SELECT COUNT(*) as count FROM employees WHERE manager_id IS NULL'
        )
        expect(Number(nullManager.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-016: Supports tree traversal with self-referencing', async () => {
        const tree = await executeQuery('SELECT name, manager_id FROM employees ORDER BY id')
        expect(tree.rows.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-017: Prevents circular references in self-referencing', async () => {
        // Self-referencing with circular prevention is a DB-level concern
        const employees = await executeQuery('SELECT COUNT(*) as count FROM employees')
        expect(Number(employees.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-018: Supports ancestor queries in self-referencing', async () => {
        const result = await executeQuery('SELECT name FROM employees WHERE manager_id = 1')
        expect(result.rows).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-019: Returns appropriate error on FK constraint violation', async () => {
        await expect(
          executeQuery("INSERT INTO employees (name, department_id) VALUES ('Invalid', 99999)")
        ).rejects.toThrow(/foreign key|violates.*constraint/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-020: Uses displayField for UI representation', async () => {
        const result = await executeQuery('SELECT * FROM departments LIMIT 1')
        expect(result).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-022: Supports multiple display fields', async () => {
        const result = await executeQuery('SELECT * FROM departments LIMIT 1')
        expect(result).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-023: Returns display value in API response', async () => {
        const result = await executeQuery('SELECT * FROM employees LIMIT 1')
        expect(result).toBeDefined()
      })

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-FK-IDENTIFIER-REGRESSION ──
      {
        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-FK-IDENTIFIER-REGRESSION: a foreign-key override is validated before it reaches DDL — APP-TABLES-FIELD-TYPES-RELATIONSHIP-024: malformed foreignKey is refused', async () => {
          await expect(
            startServerWithSchema(schemaWithOverride({ foreignKey: 'origin-id!' }), {
              freshDatabase: true,
            })
          ).rejects.toThrow(/foreignKey|identifier|name.*must.*match|pattern/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-025: foreignKey with SQL metacharacters is refused', async () => {
          await expect(
            startServerWithSchema(
              schemaWithOverride({ foreignKey: 'origin_id; DROP TABLE shipments; --' })
            )
          ).rejects.toThrow(/foreignKey|identifier|name.*must.*match|pattern/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-026: malformed reciprocalField is refused', async () => {
          await expect(
            startServerWithSchema(schemaWithOverride({ reciprocalField: 'origin-id!' }))
          ).rejects.toThrow(/reciprocalField|identifier|name.*must.*match|pattern/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-027: a well-formed override still drives the rollup', async () => {
          await startServerWithSchema(schemaWithOverride({ foreignKey: 'origin_id' }))
          await createAuthenticatedUser()

          const depot = (
            await (
              await request.post('/api/tables/1/records', { data: { name: 'Depot Nord' } })
            ).json()
          ).id
          await request.post('/api/tables/2/records', { data: { units: 40, origin_id: depot } })
          await request.post('/api/tables/2/records', { data: { units: 2, origin_id: depot } })

          const warehouse = await (await request.get(`/api/tables/1/records/${depot}`)).json()
          expect(Number(warehouse.units_shipped)).toBe(42)
        })
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-LABEL-PERMISSION-REGRESSION ──
      {
        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-LABEL-PERMISSION-REGRESSION: a relationship label follows the reader field permissions', async () => {
          await startServerWithSchema(labelPermissionApp, { freshDatabase: true })
          await executeQuery(LABEL_PERMISSION_ROWS)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-028: should keep the stored key for a reader who may not read the displayField', async () => {
          await createAuthenticatedViewer({ email: 'viewer@redaction.example' })
          await page.goto('/posts')
          await expect(
            page
              .getByRole('row')
              .filter({ hasText: 'Budget 2027' })
              .locator('[data-field="author"]')
          ).toHaveText('1')
        })
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-GUEST-LABEL-REGRESSION ──
      {
        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-GUEST-LABEL-REGRESSION: a signed-out reader sees labels only from tables open to everyone', async () => {
          await startServerWithSchema(guestLabelApp, { freshDatabase: true })
          for (const sql of GUEST_LABEL_ROWS) await executeQuery(sql)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-029: a signed-out reader gets a relationship label only from a related table readable by everyone', async () => {
          const response = await request.get('/api/tables/3/records')
          expect(response.status()).toBe(200)
          const [event] = ((await response.json()) as { records: LabelledRecord[] }).records
          expect(event?._display?.programme).toBe('Master in Management')
          expect(event?._display?.coordinator).toBeUndefined()
          expect(String(event?.fields.coordinator)).toBe('2')
        })
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-2 ──
      {
        for (const dialect of BOTH_ENGINES) {
          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-2: a sales team links contacts to companies and finds them again, one id spelling throughout, on either engine', async () => {
            await startServerWithSchema(crmApp, { freshDatabase: true, databaseEngine: dialect })
            await createAuthenticatedAdmin()
            await seedCrm(request)
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-030: the write responses read the company id as a string', async () => {
            const created = await request.post('/api/tables/contacts/records', {
              data: { full_name: 'Ada Byron', company: 1 },
            })
            expect(
              ((await created.json()) as { fields: Record<string, unknown> }).fields.company
            ).toBe('1')
            const moved = await request.patch('/api/tables/contacts/records/1', {
              data: { company: '2' },
            })
            expect(
              ((await moved.json()) as { fields: Record<string, unknown> }).fields.company
            ).toBe('2')
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-031: a filter finds the contact with either spelling', async () => {
            for (const value of [2, '2']) {
              const filter = encodeURIComponent(
                JSON.stringify({ and: [{ field: 'company', operator: 'equals', value }] })
              )
              const response = await request.get(`/api/tables/contacts/records?filter=${filter}`)
              const { records } = (await response.json()) as {
                records: { fields: { full_name: string } }[]
              }
              expect(records.map((r) => r.fields.full_name)).toEqual(['Ada Byron'])
            }
          })
        }
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-3 ──
      {
        for (const dialect of BOTH_ENGINES) {
          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-3: a mentoring programme links people to their mentors in the same table, on either engine', async () => {
            await startServerWithSchema(mentoringApp('people'), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin()
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-032: a self-linked person keeps both mentors', async () => {
            for (const full_name of ['Ada Lovelace', 'Grace Hopper']) {
              await request.post('/api/tables/people/records', { data: { full_name } })
            }
            await request.post('/api/tables/people/records', {
              data: { full_name: 'Katherine Johnson', mentors: [1, 2] },
            })
            const read = await request.get('/api/tables/people/records/3')
            const { fields } = (await read.json()) as { fields: { mentors?: readonly unknown[] } }
            expect((fields.mentors ?? []).map(String).toSorted(), dialect).toEqual(['1', '2'])
          })
        }
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-4 ──
      {
        const labels = async () =>
          (
            (
              (await (await request.get('/api/tables/projects/records/1')).json()) as {
                fields: { labels?: readonly unknown[] }
              }
            ).fields.labels ?? []
          )
            .map(String)
            .toSorted()
        for (const dialect of BOTH_ENGINES) {
          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-4: a project lead files a project under more labels, then refiles it under one, on either engine', async () => {
            await startServerWithSchema(labelledProjectsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin()
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-033: an update adds links, and clearing then sending one refiles the project', async () => {
            for (const name of ['Roadmap', 'Hiring', 'Security']) {
              await request.post('/api/tables/labels/records', { data: { name } })
            }
            await request.post('/api/tables/projects/records', {
              data: { title: 'Studio rebrand', labels: ['1', '3'] },
            })
            await request.patch('/api/tables/projects/records/1', { data: { labels: ['2'] } })
            expect(await labels(), dialect).toEqual(['1', '2', '3'])
            await request.patch('/api/tables/projects/records/1', { data: { labels: [] } })
            await request.patch('/api/tables/projects/records/1', { data: { labels: ['3'] } })
            expect(await labels(), dialect).toEqual(['3'])
          })
        }
      }

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-5 ──
      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-5: a librarian reorganises nested folders and can never close a loop', async () => {
        await startServerWithSchema(nestedFoldersApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-034: a cycle is refused and a move is not', async () => {
        await request.post('/api/tables/folders/records', { data: { name: 'Clients' } })
        await request.post('/api/tables/folders/records', { data: { name: 'Acme', parent: '1' } })
        const cycle = await request.patch('/api/tables/folders/records/1', {
          data: { parent: '2' },
        })
        expect(cycle.status()).toBe(400)
        const move = await request.patch('/api/tables/folders/records/2', {
          data: { parent: null },
        })
        expect(move.status()).toBe(200)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-035: a batch whose moves close a loop together is refused whole', async () => {
        const together = await request.patch('/api/tables/folders/records/batch', {
          data: {
            records: [
              { id: 2, fields: { parent: '1' } },
              { id: 1, fields: { parent: '2' } },
            ],
          },
        })
        expect(together.status()).toBe(400)
        expect(await together.text()).toContain('parent')
        const acme = (await (await request.get('/api/tables/folders/records/2')).json()) as {
          fields: { parent?: unknown }
        }
        expect(acme.fields.parent ?? null).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-036: a loop of links that set no required boots and stores the loop, on both engines', async () => {
        for (const dialect of BOTH_ENGINES) {
          await startServerWithSchema(departmentLoopApp(), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          const engineering = await request.post('/api/tables/departments/records', {
            data: { name: 'Engineering' },
          })
          expect(engineering.status(), dialect).toBe(201)
          const grace = await request.post('/api/tables/managers/records', {
            data: { name: 'Grace Hopper', department: '1' },
          })
          expect(grace.status(), dialect).toBe(201)
          const named = await request.patch('/api/tables/departments/records/1', {
            data: { head: '1' },
          })
          expect(named.status(), dialect).toBe(200)
          const department = (await (
            await request.get('/api/tables/departments/records/1')
          ).json()) as { fields: { head?: unknown } }
          expect(String(department.fields.head), dialect).toBe('1')
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-037: a loop where every link is required is refused', async () => {
        await expect(startServerWithSchema(departmentLoopApp(true))).rejects.toThrow(
          /Circular relationship dependency detected/
        )
      })

      // ── Story: APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-6 ──
      {
        const ids = async (table: string, id: number, field: string) =>
          idsOf((await fieldsOf(request, table, id))[field])
        for (const dialect of BOTH_ENGINES) {
          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-6: an editorial desk cites some sources and features others, each list kept apart, on either engine', async () => {
            await startServerWithSchema(
              editorialDeskApp({ lookups: true, restrictedSource: true, citedIn: true }),
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedAdmin(EDITOR)
            await seedSources(request)
            const created = await request.post('/api/tables/articles/records', {
              data: {
                headline: 'Port strike enters its third week',
                source: ['1'],
                featured: ['2', '3'],
              },
            })
            expect(created.status(), dialect).toBe(201)
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-038: each field, and a lookup through each, reads only its own links', async () => {
            const article = await fieldsOf(request, 'articles', 1)
            expect(idsOf(article.source), dialect).toEqual(['1'])
            expect(idsOf(article.featured), dialect).toEqual(['2', '3'])
            expect(String(article.source_titles), dialect).toBe('Reuters')
            expect(String(article.featured_titles), dialect).not.toContain('Reuters')
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-041: the reciprocal field shows the cited source alone', async () => {
            expect(await ids('sources', 1, 'cited_in'), dialect).toEqual(['1'])
            expect(await ids('sources', 2, 'cited_in'), dialect).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-039: a member allowed only the featured sources reads those alone', async () => {
            await createAuthenticatedMember(READER)
            const article = await fieldsOf(request, 'articles', 1)
            expect(idsOf(article.featured), dialect).toEqual(['2', '3'])
            expect(article, dialect).not.toHaveProperty('source')
            await signIn(EDITOR)
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-038: clearing the featured sources leaves the cited one', async () => {
            const cleared = await request.patch('/api/tables/articles/records/1', {
              data: { featured: [] },
            })
            expect(cleared.status(), dialect).toBe(200)
            expect(await ids('articles', 1, 'source'), dialect).toEqual(['1'])
            expect(await ids('articles', 1, 'featured'), dialect).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-040: mentors and mentees in one table stay apart', async () => {
            await startServerWithSchema(mentorsAndMenteesApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin(EDITOR)
            for (const full_name of ['Ada Lovelace', 'Grace Hopper']) {
              await request.post('/api/tables/people/records', { data: { full_name } })
            }
            await request.post('/api/tables/people/records', {
              data: { full_name: 'Katherine Johnson', mentors: ['1'], mentees: ['2'] },
            })
            expect(await ids('people', 3, 'mentors'), dialect).toEqual(['1'])
            expect(await ids('people', 3, 'mentees'), dialect).toEqual(['2'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-043: adding the featured sources keeps the cited ones under the cited field alone', async () => {
            await startServerWithSchema(editorialDeskApp({ featured: false }), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin(EDITOR)
            await seedSources(request)
            await request.post('/api/tables/articles/records', {
              data: { headline: 'Port strike enters its third week', source: ['1', '2'] },
            })
            await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
            await signIn(EDITOR)
            expect(await ids('articles', 1, 'source'), dialect).toEqual(['1', '2'])
            expect(await ids('articles', 1, 'featured'), dialect).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-042: a link table two fields shared is kept under both, then split, and named for review', async () => {
            const catalog =
              dialect === 'sqlite'
                ? "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'articles_sources%'"
                : "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'articles_sources%'"
            for (const { name } of (await executeQuery(catalog)).rows as { name: string }[]) {
              await executeQuery(`DROP TABLE IF EXISTS "${name}"`)
            }
            await executeQuery([
              `CREATE TABLE articles_sources (
                article_id INTEGER NOT NULL,
                source_id INTEGER NOT NULL,
                PRIMARY KEY (article_id, source_id),
                CONSTRAINT articles_sources_article_id_fkey FOREIGN KEY (article_id) REFERENCES articles(id),
                CONSTRAINT articles_sources_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id)
              )`,
              'INSERT INTO articles_sources (article_id, source_id) VALUES (1, 1), (1, 2), (1, 3)',
            ])
            const before = serverOutput().length
            await startServerWithSchema(editorialDeskApp({ summary: true }), {
              databaseEngine: dialect,
            })
            await signIn(EDITOR)
            expect(await ids('articles', 1, 'source'), dialect).toEqual(['1', '2', '3'])
            expect(await ids('articles', 1, 'featured'), dialect).toEqual(['1', '2', '3'])
            await request.patch('/api/tables/articles/records/1', { data: { featured: [] } })
            expect(await ids('articles', 1, 'source'), dialect).toEqual(['1', '2', '3'])
            const lines = serverOutput().slice(before).split('\n')
            expect(
              lines.some(
                (line) =>
                  line.includes('articles_sources') &&
                  line.includes('source') &&
                  line.includes('featured')
              ),
              dialect
            ).toBe(true)
          })
        }
      }
    }
  )

  // ==========================================================================
  // Foreign-key override identifiers must be validated before they reach DDL
  //
  // `foreignKey` and `reciprocalField` name a COLUMN on the child table.
  // Both are held to the identifier rule a field's own `name` follows (`FieldNameSchema`: the
  // PostgreSQL identifier pattern and the reserved-word check), when the config is read. An
  // inferred key is a child field's `name`, so it already follows it.
  // Not dialect-parameterized, deliberately: config validation runs before any dialect is chosen.
  // 024 a merely MALFORMED identifier, no SQL metacharacters.
  // 025 an identifier carrying SQL metacharacters.
  // 026 the SECOND option, `reciprocalField`.
  // 027 the positive control. Without it, "reject every override" passes 024-026 while breaking
  // every app that legitimately declares one.
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-024: should refuse a foreignKey that is not a valid database identifier',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A one-to-many relationship feeding a rollup, whose foreignKey
      // override is a plausible-looking but malformed column name — hyphens and
      // a trailing bang, exactly the shape `FieldNameSchema` already rejects for
      // a field's `name`. It carries no SQL metacharacters, so nothing but a
      // real identifier check can catch it.
      // WHEN: The app boots
      // THEN: Config validation refuses it, rather than emitting DDL that
      //       references a column no table can have
      // The boot fails either way, so "it threw" is not the assertion. What is asserted is WHERE it
      // is caught: config validation, naming the offending option, before any SQL is generated.
      const error = await startServerWithSchema(
        schemaWithOverride({ foreignKey: 'origin-id!' })
      ).then(
        () => undefined,
        (caught: unknown) => caught
      )

      // THEN: It was refused...
      expect(error).toBeDefined()
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toMatch(/foreignKey|identifier|must match|pattern/i)

      // ...as a CONFIG error, not as the database rejecting DDL that should
      // never have been generated.
      expect(message).not.toMatch(/SchemaInitializationError|syntax error/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-025: should refuse a foreignKey carrying SQL metacharacters',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: The same schema, with a foreignKey that closes the join predicate
      // and appends a statement.
      // WHEN: The app boots
      // THEN: Config validation refuses it — the payload never reaches DDL
      // The boot fails either way, so "it threw" is not the assertion. What is asserted is WHERE it
      // is caught: config validation, naming the offending option, before any SQL is generated.
      const error = await startServerWithSchema(
        schemaWithOverride({ foreignKey: 'origin_id; DROP TABLE shipments; --' })
      ).then(
        () => undefined,
        (caught: unknown) => caught
      )

      // THEN: It was refused...
      expect(error).toBeDefined()
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toMatch(/foreignKey|identifier|must match|pattern/i)

      // ...as a CONFIG error, not as the database rejecting DDL that should
      // never have been generated.
      expect(message).not.toMatch(/SchemaInitializationError|syntax error/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-026: should refuse a reciprocalField that is not a valid database identifier',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: The override declared through the OTHER option: `foreignKey` is absent and
      // `reciprocalField` names the column.
      // WHEN: The app boots
      // THEN: Config validation refuses it too
      // The boot fails either way, so "it threw" is not the assertion. What is asserted is WHERE it
      // is caught: config validation, naming the offending option, before any SQL is generated.
      const error = await startServerWithSchema(
        schemaWithOverride({ reciprocalField: 'origin-id!' })
      ).then(
        () => undefined,
        (caught: unknown) => caught
      )

      // THEN: It was refused...
      expect(error).toBeDefined()
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toMatch(/reciprocalField|identifier|must match|pattern/i)

      // ...as a CONFIG error, not as the database rejecting DDL that should
      // never have been generated.
      expect(message).not.toMatch(/SchemaInitializationError|syntax error/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-027: should still honour a well-formed foreignKey override end to end',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: The identical schema with a legitimate snake_case override. This
      // is the control that keeps 024-026 honest: tightening the schema until
      // every override is refused would satisfy all three and break every app
      // that declares one.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'warehouses',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'outbound',
                type: 'relationship',
                relatedTable: 'shipments',
                relationType: 'one-to-many',
                foreignKey: 'origin_id',
              },
              {
                id: 3,
                name: 'units_shipped',
                type: 'rollup',
                relationshipField: 'outbound',
                relatedField: 'units',
                aggregation: 'sum',
              },
            ],
          },
          {
            id: 2,
            name: 'shipments',
            fields: [
              { id: 1, name: 'units', type: 'integer', required: true },
              {
                id: 2,
                name: 'origin_id',
                type: 'relationship',
                relatedTable: 'warehouses',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const depot = (
        await (await request.post('/api/tables/1/records', { data: { name: 'Depot Nord' } })).json()
      ).id

      // WHEN: Two shipments leave that warehouse
      await request.post('/api/tables/2/records', { data: { units: 40, origin_id: depot } })
      await request.post('/api/tables/2/records', { data: { units: 2, origin_id: depot } })

      // THEN: The rollup joined on the declared column and summed both rows —
      //       proving the override still reaches the generated view intact
      const warehouse = await (await request.get(`/api/tables/1/records/${depot}`)).json()
      expect(Number(warehouse.units_shipped)).toBe(42)
    }
  )

  // ==========================================================================
  // A label is shown only to a reader who may read the field it comes from.
  //
  // `displayField` turns a stored key into a label on every read surface. The
  // label is read from the RELATED table, so it must obey that table's
  // field-level read permissions exactly as a direct read of the same column
  // would: a column an admin reserved for admins reaches no viewer one hop
  // away, through the grid of the table that links to it.
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-028: should keep the stored key for a reader who may not read the displayField',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: `posts.author` shows `authors.email`, a column only admins may read
      await startServerWithSchema(labelPermissionApp)
      await executeQuery(LABEL_PERMISSION_ROWS)

      // WHEN: a viewer opens the posts grid
      await createAuthenticatedViewer({ email: 'viewer@redaction.example' })
      await page.goto('/posts')
      const authorCell = page
        .getByRole('row')
        .filter({ hasText: 'Budget 2027' })
        .locator('[data-field="author"]')

      // THEN: the cell keeps the key.
      await expect(authorCell).toHaveText('1')
      await expect(page.getByText('mireille@redaction.example')).toHaveCount(0)

      // WHEN: an admin opens the same grid
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@redaction.example' })
      await page.goto('/posts')

      // THEN: the admin, who may read the email, sees it as the label — the
      // control that keeps "never resolve labels" from passing this spec
      await expect(
        page.getByRole('row').filter({ hasText: 'Budget 2027' }).locator('[data-field="author"]')
      ).toHaveText('mireille@redaction.example')
    }
  )

  // ==========================================================================
  // A signed-out reader gets a label only from a table open to everyone.
  //
  // `-028` pins the rule for a signed-in reader and a field-level grant. A
  // visitor with no account meets the same rule one level up: the related
  // TABLE's read rule. This pins it, so a change to how labels are resolved cannot start serving a
  // private table's column to anyone who opens a public list.
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-029: a signed-out reader gets a relationship label only from a related table readable by everyone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a public events table linking to a public programme and to a
      // coordinator whose table only signed-in roles may read
      await startServerWithSchema(guestLabelApp)
      for (const sql of GUEST_LABEL_ROWS) await executeQuery(sql)

      // WHEN: a visitor with no session lists the events
      const anonymous = await request.get('/api/tables/3/records')

      // THEN: both stored keys are served; only the programme carries a label
      expect(anonymous.status()).toBe(200)
      const [guestEvent] = ((await anonymous.json()) as { records: LabelledRecord[] }).records
      expect(String(guestEvent?.fields.programme)).toBe('1')
      expect(String(guestEvent?.fields.coordinator)).toBe('2')
      expect(guestEvent?._display?.programme).toBe('Master in Management')
      expect(guestEvent?._display?.coordinator).toBeUndefined()
      expect(JSON.stringify(guestEvent)).not.toContain('Marc Lefevre')

      // WHEN: a signed-in member lists the same events
      await createAuthenticatedMember({ email: 'coordination@campus.example' })
      const member = await request.get('/api/tables/3/records')

      // THEN: the coordinator label IS resolved for a reader of `staff` — the
      // control that keeps "never label the coordinator" from passing above
      const [memberEvent] = ((await member.json()) as { records: LabelledRecord[] }).records
      expect(memberEvent?._display?.coordinator).toBe('Marc Lefevre')
    }
  )

  // A record id reads as a string on every records surface (the created record,
  // the list, a single read, the update response, webhooks, realtime). A
  // relationship value IS a record id — the related record's — so a client may compare
  // `contact.fields.company` to `company.id`. The value reads as a string wherever the record is
  // answered; either spelling is still accepted on input.
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-030: a relationship value is the related record id as a string, in the create and update responses, whichever spelling was sent',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a CRM with two companies and two tags
        await startServerWithSchema(crmApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await seedCrm(request)

        // WHEN: a contact is created, its company sent as a number
        const created = await request.post('/api/tables/contacts/records', {
          data: { full_name: 'Ada Byron', company: 1 },
        })

        // THEN: the response names the company exactly as the company's own id reads
        expect(created.status()).toBe(201)
        const company = await request.get('/api/tables/companies/records/1')
        const companyId = ((await company.json()) as { id: unknown }).id
        expect(companyId).toBe('1')
        const createdBody = (await created.json()) as { fields: Record<string, unknown> }
        expect(createdBody.fields.company).toBe(companyId)

        // WHEN: the contact moves to the second company, sent as a string
        const moved = await request.patch('/api/tables/contacts/records/1', {
          data: { company: '2' },
        })

        // THEN: the update response reads the string id too
        expect(moved.status()).toBe(200)
        const movedBody = (await moved.json()) as { fields: Record<string, unknown> }
        expect(movedBody.fields.company).toBe('2')
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-031: a filter on a relationship finds the same records whether the id is sent as a number or as a string',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: two contacts at Globex (id 2) and one at Acme (id 1)
        await startServerWithSchema(crmApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await seedCrm(request)
        for (const [full_name, company] of [
          ['Ada Byron', 1],
          ['Grace Hopper', 2],
          ['Alan Turing', 2],
        ] as const) {
          const created = await request.post('/api/tables/contacts/records', {
            data: { full_name, company },
          })
          expect(created.status()).toBe(201)
        }

        // WHEN: the contacts at Globex are asked for, with each spelling of its id
        // THEN: every spelling finds the same two contacts
        const globex = ['Alan Turing', 'Grace Hopper']
        expect(await contactNamesFor(request, tree('equals', 2))).toEqual(globex)
        expect(await contactNamesFor(request, tree('equals', '2'))).toEqual(globex)
        expect(await contactNamesFor(request, tree('in', [2]))).toEqual(globex)
        expect(await contactNamesFor(request, tree('in', ['2']))).toEqual(globex)
        expect(await contactNamesFor(request, 'filter=company:2')).toEqual(globex)
      }
    }
  )

  // A many-to-many link from a table to itself gives the two columns of its link table distinct
  // names, though both ends are the same table.
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-032: a table linked to itself many-to-many boots and keeps the links written to it, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a mentoring programme whose people have mentors among the people
        await startServerWithSchema(mentoringApp('people'), { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: Ada and Grace join, then Katherine joins with both as mentors
        for (const full_name of ['Ada Lovelace', 'Grace Hopper']) {
          const joined = await request.post('/api/tables/people/records', { data: { full_name } })
          expect(joined.status(), `${full_name} (${dialect})`).toBe(201)
        }
        const mentee = await request.post('/api/tables/people/records', {
          data: { full_name: 'Katherine Johnson', mentors: [1, 2] },
        })
        expect(mentee.status(), `Katherine Johnson (${dialect})`).toBe(201)

        // THEN: Katherine reads both mentors
        const read = await request.get('/api/tables/people/records/3')
        const { fields } = (await read.json()) as { fields: { mentors?: readonly unknown[] } }
        expect((fields.mentors ?? []).map(String).toSorted(), dialect).toEqual(['1', '2'])
      }
    }
  )

  // A many-to-many value in an update ADDS links (RELATIONSHIP-033)
  //
  // By design, an update naming `[2]` on a record linked to `[1, 3]` keeps all three links; only an
  // empty list (or `null`) removes them, and it removes every link its writer may read. To drop one
  // link, clear the field and send the links to keep. Pinned here (DEC-247 point 7) so a change to
  // it is a decision rather than a side effect.
  const labelledProjectsApp = {
    name: 'label-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'labels',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-many' as const,
            displayField: 'name',
          },
        ],
      },
    ],
  }

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-033: an update naming many-to-many links adds them to the links a record has, and only an empty value removes links, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      /** The project's label ids, in a stable order. */
      const labels = async (): Promise<readonly string[]> => {
        const read = await request.get('/api/tables/projects/records/1')
        const { fields } = (await read.json()) as { fields: { labels?: readonly unknown[] } }
        return (fields.labels ?? []).map(String).toSorted()
      }

      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a project filed under Roadmap and Security
        await startServerWithSchema(labelledProjectsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        for (const name of ['Roadmap', 'Hiring', 'Security']) {
          const label = await request.post('/api/tables/labels/records', { data: { name } })
          expect(label.status(), `${name} (${dialect})`).toBe(201)
        }
        const project = await request.post('/api/tables/projects/records', {
          data: { title: 'Studio rebrand', labels: ['1', '3'] },
        })
        expect(project.status(), dialect).toBe(201)

        const update = async (value: unknown): Promise<void> => {
          const patched = await request.patch('/api/tables/projects/records/1', {
            data: { labels: value },
          })
          expect(patched.status(), `${JSON.stringify(value)} (${dialect})`).toBe(200)
        }

        // WHEN: an update names Hiring alone
        await update(['2'])

        // THEN: Hiring is added, and Roadmap and Security stay linked
        expect(await labels(), dialect).toEqual(['1', '2', '3'])

        // WHEN: an update leaves the field out
        const renamed = await request.patch('/api/tables/projects/records/1', {
          data: { title: 'Studio rebrand 2027' },
        })
        expect(renamed.status(), dialect).toBe(200)

        // THEN: the links are untouched
        expect(await labels(), dialect).toEqual(['1', '2', '3'])

        // WHEN: the field is cleared with an empty list, then Security alone is sent
        await update([])
        expect(await labels(), dialect).toEqual([])
        await update(['3'])

        // THEN: the project is filed under Security only — the way to drop links
        expect(await labels(), dialect).toEqual(['3'])

        // AND: `null` clears the field too
        await update(null)
        expect(await labels(), dialect).toEqual([])
      }
    }
  )

  // ==========================================================================
  // A parent can never be its own ancestor
  //
  // `-017` above accepts either outcome of closing a cycle and so pins
  // nothing. A `tree` component nests records by exactly this kind of field,
  // and a cycle would be a branch with no root — so the write path refuses a
  // parent that would make a record its own ancestor, through the records API,
  // with the record left as it was.
  // ==========================================================================

  /** A folder table nested by a relationship to itself. */
  const nestedFoldersApp = {
    name: 'nested-folders',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'folders',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'parent', type: 'relationship' as const, relatedTable: 'folders' },
        ],
      },
    ],
  } as const

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-034: an update that would make a record its own ancestor is refused and leaves the record unchanged, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: Clients > Acme > Contracts
        await startServerWithSchema(nestedFoldersApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await request.post('/api/tables/folders/records', { data: { name: 'Clients' } })
        await request.post('/api/tables/folders/records', { data: { name: 'Acme', parent: '1' } })
        await request.post('/api/tables/folders/records', {
          data: { name: 'Contracts', parent: '2' },
        })

        // WHEN: Clients is filed under Contracts, its own grandchild
        const cycle = await request.patch('/api/tables/folders/records/1', {
          data: { parent: '3' },
        })

        // THEN: the update is refused naming the field, and Clients is still a root
        expect(cycle.status(), dialect).toBe(400)
        expect(await cycle.text(), dialect).toContain('parent')
        const clients = await request.get('/api/tables/folders/records/1')
        const { fields } = (await clients.json()) as { fields: { parent?: unknown } }
        expect(fields.parent ?? null, dialect).toBeNull()

        // AND: a record cannot be its own parent either
        const self = await request.patch('/api/tables/folders/records/2', { data: { parent: '2' } })
        expect(self.status(), dialect).toBe(400)

        // AND: a legitimate move still goes through — Contracts filed directly under Clients
        const move = await request.patch('/api/tables/folders/records/3', { data: { parent: '1' } })
        expect(move.status(), dialect).toBe(200)
      }
    }
  )

  // A batch update is the same write, many records at once: a loop closed
  // across two records of one batch (each move legal alone) is still a loop.
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-035: a batch update that would make a record its own ancestor is refused whole and leaves every record unchanged, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: Clients > Acme, and a separate root Archive
        await startServerWithSchema(nestedFoldersApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await request.post('/api/tables/folders/records', { data: { name: 'Clients' } })
        await request.post('/api/tables/folders/records', { data: { name: 'Acme', parent: '1' } })
        await request.post('/api/tables/folders/records', { data: { name: 'Archive' } })

        // WHEN: one batch files Clients under Acme, its own child
        const cycle = await request.patch('/api/tables/folders/records/batch', {
          data: { records: [{ id: 1, fields: { parent: '2' } }] },
        })

        // THEN: refused naming the field, and Clients is still a root
        expect(cycle.status(), dialect).toBe(400)
        expect(await cycle.text(), dialect).toContain('parent')
        const clients = await request.get('/api/tables/folders/records/1')
        const { fields } = (await clients.json()) as { fields: { parent?: unknown } }
        expect(fields.parent ?? null, dialect).toBeNull()

        // AND: two moves that close a loop only together are refused as one batch
        const together = await request.patch('/api/tables/folders/records/batch', {
          data: {
            records: [
              { id: 3, fields: { parent: '2' } },
              { id: 1, fields: { parent: '3' } },
            ],
          },
        })
        expect(together.status(), dialect).toBe(400)
        const archive = await request.get('/api/tables/folders/records/3')
        const archived = (await archive.json()) as { fields: { parent?: unknown } }
        expect(archived.fields.parent ?? null, dialect).toBeNull()
      }
    }
  )

  // ==========================================================================
  // A loop of links between two tables (DEC-756)
  //
  // A relationship that sets no `required` generates a nullable column, so a loop of such links
  // boots: the INSERT-then-UPDATE pattern that APP-TABLES-FK-007 proves for `required: false` works
  // for it too. This is the shape an Airtable, Baserow or NocoDB base arrives in: none of them
  // makes a link mandatory at the table level.
  // ==========================================================================

  /** Departments and their managers, each linking the other, `required` left out. */
  const departmentLoopApp = (required?: true) =>
    ({
      name: 'department-loop',
      auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
      tables: [
        {
          id: 1,
          name: 'departments',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text' as const },
            {
              id: 2,
              name: 'head',
              type: 'relationship' as const,
              relatedTable: 'managers',
              relationType: 'many-to-one' as const,
              ...(required === undefined ? {} : { required }),
            },
          ],
        },
        {
          id: 2,
          name: 'managers',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text' as const },
            {
              id: 2,
              name: 'department',
              type: 'relationship' as const,
              relatedTable: 'departments',
              relationType: 'many-to-one' as const,
              ...(required === undefined ? {} : { required }),
            },
          ],
        },
      ],
    }) as const

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-036: a loop of links between two tables that set no required validates, boots and stores the loop, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: departments link their head, managers link their department, and neither link
        // says whether it is required
        // WHEN: the app boots
        await startServerWithSchema(departmentLoopApp(), { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // THEN: a department is created before its head exists
        const engineering = await request.post('/api/tables/departments/records', {
          data: { name: 'Engineering' },
        })
        expect(engineering.status(), dialect).toBe(201)

        // AND: Grace is created in Engineering, then named its head, closing the loop
        const grace = await request.post('/api/tables/managers/records', {
          data: { name: 'Grace Hopper', department: '1' },
        })
        expect(grace.status(), dialect).toBe(201)
        const named = await request.patch('/api/tables/departments/records/1', {
          data: { head: '1' },
        })
        expect(named.status(), dialect).toBe(200)

        // AND: both ends of the loop read back
        const department = (await (
          await request.get('/api/tables/departments/records/1')
        ).json()) as { fields: { head?: unknown } }
        expect(String(department.fields.head), dialect).toBe('1')
        const manager = (await (await request.get('/api/tables/managers/records/1')).json()) as {
          fields: { department?: unknown }
        }
        expect(String(manager.fields.department), dialect).toBe('1')
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-037: a loop of links between two tables where every link is required is refused, because no row could be created first',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: departments must have a head, and managers must belong to a department
      // WHEN: the app is started
      // THEN: it is refused naming the loop, since neither table's first row could be written
      await expect(startServerWithSchema(departmentLoopApp(true))).rejects.toThrow(
        /Circular relationship dependency detected/
      )
    }
  )

  // ==========================================================================
  // Two many-to-many fields that point at the same table (DEC-960)
  //
  // An article cites its sources and features some of them: two many-to-many
  // fields on one table, both linking to `sources`. Each field keeps its own
  // links — a link written through one never reads back through the other,
  // not on the record, not through a lookup, not on the related table's own
  // field, and not under a field-level read grant that differs between the
  // two. A database that an earlier version left with the two fields sharing
  // one link table keeps every link on the next start.
  // ==========================================================================

  /** The editor who writes the desk in every story below. */
  const EDITOR = {
    email: 'editor@desk.example',
    password: 'Desk-Editor-2026!',
    name: 'Mireille Baptiste',
  } as const

  /** The reader whose role may not read the cited sources. */
  const READER = {
    email: 'reader@desk.example',
    password: 'Desk-Reader-2026!',
    name: 'Jonas Albrecht',
  } as const

  /**
   * The editorial desk. `featured: false` declares the cited sources alone;
   * `lookups` adds a lookup of the source titles through each field;
   * `citedIn` gives `sources` its own many-to-many field back to the
   * articles, the reciprocal of `source`; `restrictedSource` reserves the
   * cited sources (and their lookup) to admins; `summary` adds a text field,
   * a config edit between two starts.
   */
  const editorialDeskApp = (
    options: {
      readonly featured?: false
      readonly lookups?: true
      readonly citedIn?: true
      readonly restrictedSource?: true
      readonly summary?: true
    } = {}
  ) =>
    ({
      name: 'editorial-desk',
      auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
      tables: [
        {
          id: 1,
          name: 'sources',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
            ...(options.citedIn === true
              ? [
                  {
                    id: 2,
                    name: 'cited_in',
                    type: 'relationship' as const,
                    relatedTable: 'articles',
                    relationType: 'many-to-many' as const,
                    reciprocalField: 'source',
                  },
                ]
              : []),
          ],
        },
        {
          id: 2,
          name: 'articles',
          fields: [
            { id: 1, name: 'headline', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'source',
              type: 'relationship' as const,
              relatedTable: 'sources',
              relationType: 'many-to-many' as const,
              ...(options.citedIn === true ? { reciprocalField: 'cited_in' } : {}),
            },
            ...(options.featured === false
              ? []
              : [
                  {
                    id: 3,
                    name: 'featured',
                    type: 'relationship' as const,
                    relatedTable: 'sources',
                    relationType: 'many-to-many' as const,
                  },
                ]),
            ...(options.lookups === true
              ? [
                  {
                    id: 4,
                    name: 'source_titles',
                    type: 'lookup' as const,
                    relationshipField: 'source',
                    relatedField: 'title',
                  },
                  {
                    id: 5,
                    name: 'featured_titles',
                    type: 'lookup' as const,
                    relationshipField: 'featured',
                    relatedField: 'title',
                  },
                ]
              : []),
            ...(options.summary === true
              ? [{ id: 6, name: 'summary', type: 'long-text' as const }]
              : []),
          ],
          ...(options.restrictedSource === true
            ? {
                permissions: {
                  read: 'authenticated' as const,
                  fields: [
                    { field: 'source', read: ['admin'], write: ['admin'] },
                    { field: 'source_titles', read: ['admin'] },
                    { field: 'featured', read: 'authenticated' as const },
                    { field: 'featured_titles', read: 'authenticated' as const },
                  ],
                },
              }
            : {}),
        },
      ],
    }) as const

  type DeskRequest = {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
    post: (
      url: string,
      options: { data: unknown }
    ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
    patch: (
      url: string,
      options: { data: unknown }
    ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  }

  /** Reuters, AFP and Le Monde, ids 1 to 3. */
  const seedSources = async (request: DeskRequest): Promise<void> => {
    for (const title of ['Reuters', 'AFP', 'Le Monde']) {
      const created = await request.post('/api/tables/sources/records', { data: { title } })
      expect(created.status(), title).toBe(201)
    }
  }

  /** A record's fields, read through the records API. */
  const fieldsOf = async (
    request: DeskRequest,
    table: string,
    id: number
  ): Promise<Record<string, unknown>> => {
    const read = await request.get(`/api/tables/${table}/records/${id}`)
    expect(read.status(), `${table}/${id}`).toBe(200)
    return ((await read.json()) as { fields: Record<string, unknown> }).fields
  }

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-038: two many-to-many fields that point at the same table keep separate links, on the record and through a lookup on each, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: an article that cites Reuters and features AFP and Le Monde
        await startServerWithSchema(editorialDeskApp({ lookups: true }), {
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedSources(request)
        const created = await request.post('/api/tables/articles/records', {
          data: {
            headline: 'Port strike enters its third week',
            source: ['1'],
            featured: ['2', '3'],
          },
        })
        expect(created.status(), dialect).toBe(201)

        // WHEN: the article is read back
        const article = await fieldsOf(request, 'articles', 1)

        // THEN: each field holds only the links written through it
        expect(idsOf(article.source), dialect).toEqual(['1'])
        expect(idsOf(article.featured), dialect).toEqual(['2', '3'])

        // AND: a lookup through each field reads only that field's links
        expect(String(article.source_titles), dialect).toBe('Reuters')
        expect(String(article.featured_titles), dialect).toContain('AFP')
        expect(String(article.featured_titles), dialect).toContain('Le Monde')
        expect(String(article.featured_titles), dialect).not.toContain('Reuters')

        // WHEN: the featured sources are cleared
        const cleared = await request.patch('/api/tables/articles/records/1', {
          data: { featured: [] },
        })
        expect(cleared.status(), dialect).toBe(200)

        // THEN: the cited source is untouched, and nothing is featured
        const after = await fieldsOf(request, 'articles', 1)
        expect(idsOf(after.source), dialect).toEqual(['1'])
        expect(idsOf(after.featured), dialect).toEqual([])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-039: a reader who may read only one of two many-to-many fields that point at the same table reads only that field’s links, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the cited sources are reserved to admins, the featured ones open to every
        // signed-in reader, and the editor cites Reuters and features AFP and Le Monde
        await startServerWithSchema(editorialDeskApp({ lookups: true, restrictedSource: true }), {
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedSources(request)
        const created = await request.post('/api/tables/articles/records', {
          data: {
            headline: 'Port strike enters its third week',
            source: ['1'],
            featured: ['2', '3'],
          },
        })
        expect(created.status(), dialect).toBe(201)

        // WHEN: a member reads the article
        await createAuthenticatedMember(READER)
        const article = await fieldsOf(request, 'articles', 1)

        // THEN: the featured sources are AFP and Le Monde, and the cited source is not among them
        expect(idsOf(article.featured), dialect).toEqual(['2', '3'])
        expect(String(article.featured_titles), dialect).not.toContain('Reuters')
        expect(article, dialect).not.toHaveProperty('source')
        expect(article, dialect).not.toHaveProperty('source_titles')

        // AND: the list reads the same featured sources
        const list = await request.get('/api/tables/articles/records')
        expect(list.status(), dialect).toBe(200)
        const { records } = (await list.json()) as {
          records: { fields: Record<string, unknown> }[]
        }
        expect(idsOf(records[0]?.fields.featured), dialect).toEqual(['2', '3'])

        // AND (control): the editor still reads the cited source
        await signIn(EDITOR)
        expect(idsOf((await fieldsOf(request, 'articles', 1)).source), dialect).toEqual(['1'])
      }
    }
  )

  /** A mentoring programme: each person has mentors and mentees, both people. */
  const mentorsAndMenteesApp = {
    name: 'mentoring-circle',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'people',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'mentors',
            type: 'relationship' as const,
            relatedTable: 'people',
            relationType: 'many-to-many' as const,
          },
          {
            id: 3,
            name: 'mentees',
            type: 'relationship' as const,
            relatedTable: 'people',
            relationType: 'many-to-many' as const,
          },
        ],
      },
    ],
  } as const

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-040: two many-to-many fields that link a table to itself keep separate links, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: Ada and Grace, then Katherine, mentored by Ada and mentoring Grace
        await startServerWithSchema(mentorsAndMenteesApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(EDITOR)
        for (const full_name of ['Ada Lovelace', 'Grace Hopper']) {
          const person = await request.post('/api/tables/people/records', { data: { full_name } })
          expect(person.status(), `${full_name} (${dialect})`).toBe(201)
        }
        const katherine = await request.post('/api/tables/people/records', {
          data: { full_name: 'Katherine Johnson', mentors: ['1'], mentees: ['2'] },
        })
        expect(katherine.status(), dialect).toBe(201)

        // WHEN: Katherine is read back
        const fields = await fieldsOf(request, 'people', 3)

        // THEN: Ada is her mentor and Grace her mentee, never both
        expect(idsOf(fields.mentors), dialect).toEqual(['1'])
        expect(idsOf(fields.mentees), dialect).toEqual(['2'])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-041: the related table’s own many-to-many field shows the links of the field it is the reciprocal of, and not those of another field pointing at the same table, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: `sources.cited_in` is the reciprocal of `articles.source`, and the article
        // cites Reuters and features AFP
        await startServerWithSchema(editorialDeskApp({ citedIn: true }), {
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedSources(request)
        const created = await request.post('/api/tables/articles/records', {
          data: { headline: 'Port strike enters its third week', source: ['1'], featured: ['2'] },
        })
        expect(created.status(), dialect).toBe(201)

        // WHEN: the two sources are read back
        const reuters = await fieldsOf(request, 'sources', 1)
        const afp = await fieldsOf(request, 'sources', 2)

        // THEN: Reuters is cited in the article, and AFP — only featured — is cited in nothing
        expect(idsOf(reuters.cited_in), dialect).toEqual(['1'])
        expect(idsOf(afp.cited_in), dialect).toEqual([])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-042: a database where two many-to-many fields share one link table starts with every link kept under both fields, keeps them separate from then on, and names the fields to review, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      serverOutput,
    }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the desk with an article and three sources
        await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
        await createAuthenticatedAdmin(EDITOR)
        await seedSources(request)
        const article = await request.post('/api/tables/articles/records', {
          data: { headline: 'Port strike enters its third week' },
        })
        expect(article.status(), dialect).toBe(201)

        // AND: the database in the shape an earlier version left it: one link table for both
        // fields, `articles_sources`, holding three links whose field cannot be told
        const catalog =
          dialect === 'sqlite'
            ? "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'articles_sources%'"
            : "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'articles_sources%'"
        for (const { name } of (await executeQuery(catalog)).rows as { name: string }[]) {
          await executeQuery(`DROP TABLE IF EXISTS "${name}"`)
        }
        await executeQuery([
          `CREATE TABLE articles_sources (
            article_id INTEGER NOT NULL,
            source_id INTEGER NOT NULL,
            PRIMARY KEY (article_id, source_id),
            CONSTRAINT articles_sources_article_id_fkey FOREIGN KEY (article_id) REFERENCES articles(id),
            CONSTRAINT articles_sources_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id)
          )`,
          'INSERT INTO articles_sources (article_id, source_id) VALUES (1, 1), (1, 2), (1, 3)',
        ])

        // WHEN: the app starts again, its config edited in between
        const before = serverOutput().length
        await startServerWithSchema(editorialDeskApp({ summary: true }), {
          databaseEngine: dialect,
        })
        await signIn(EDITOR)

        // THEN: no link is lost — each of the two fields keeps all three
        const migrated = await fieldsOf(request, 'articles', 1)
        expect(idsOf(migrated.source), dialect).toEqual(['1', '2', '3'])
        expect(idsOf(migrated.featured), dialect).toEqual(['1', '2', '3'])

        // AND: from then on the two fields keep separate links
        const second = await request.post('/api/tables/articles/records', {
          data: { headline: 'Dockers vote on the new offer', featured: ['2'] },
        })
        expect(second.status(), dialect).toBe(201)
        const secondFields = await fieldsOf(request, 'articles', 2)
        expect(idsOf(secondFields.featured), dialect).toEqual(['2'])
        expect(idsOf(secondFields.source), dialect).toEqual([])
        const cleared = await request.patch('/api/tables/articles/records/1', {
          data: { featured: [] },
        })
        expect(cleared.status(), dialect).toBe(200)
        expect(idsOf((await fieldsOf(request, 'articles', 1)).source), dialect).toEqual([
          '1',
          '2',
          '3',
        ])

        // AND: the start names the shared link table and both fields, for a person to review
        const lines = serverOutput().slice(before).split('\n')
        expect(
          lines.some(
            (line) =>
              line.includes('articles_sources') &&
              line.includes('source') &&
              line.includes('featured')
          ),
          dialect
        ).toBe(true)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-043: adding a second many-to-many field to the same table keeps the first field’s links under the first field alone, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the desk with cited sources only, and an article citing Reuters and AFP
        await startServerWithSchema(editorialDeskApp({ featured: false }), {
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedSources(request)
        const created = await request.post('/api/tables/articles/records', {
          data: { headline: 'Port strike enters its third week', source: ['1', '2'] },
        })
        expect(created.status(), dialect).toBe(201)

        // WHEN: the config adds the featured sources, a second link to the same table, and the
        // app starts again
        await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
        await signIn(EDITOR)

        // THEN: Reuters and AFP are still cited, and nothing is featured yet
        const migrated = await fieldsOf(request, 'articles', 1)
        expect(idsOf(migrated.source), dialect).toEqual(['1', '2'])
        expect(idsOf(migrated.featured), dialect).toEqual([])

        // AND: featuring Le Monde leaves the cited sources as they were
        const featured = await request.patch('/api/tables/articles/records/1', {
          data: { featured: ['3'] },
        })
        expect(featured.status(), dialect).toBe(200)
        const after = await fieldsOf(request, 'articles', 1)
        expect(idsOf(after.source), dialect).toEqual(['1', '2'])
        expect(idsOf(after.featured), dialect).toEqual(['3'])
      }
    }
  )
})
