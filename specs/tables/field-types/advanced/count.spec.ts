/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { generateTestDatabaseName, SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager } from '@/specs/fixtures/server'

/**
 * E2E Tests for Count Field
 *
 * Source: src/domain/models/app/table/field-types/count-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema - Exhaustive acceptance criteria
 * 2. @regression tests - TWO parallel workflows. Coverage is COLLECTIVE:
 *    - `APP-TABLES-FIELD-TYPES-COUNT-REGRESSION` — the shipped count workflow.
 *    - `APP-TABLES-FIELD-TYPES-COUNT-FK-INFERENCE-REGRESSION` — the
 *      inferred foreign key of a one-to-many (COUNT-009/010).
 *
 * The `[postgres]` count reads rest on one driver property: the app's Bun-SQL
 * client decodes `int8` as a string, which is its default. The `int8` a
 * generated lookup view emits for `COUNT(*)` therefore reaches the records
 * response schema as a string; a BigInt there would fail it with
 * `Expected FormattedFieldValue`, and any read of a table carrying a count
 * field would answer 500. COUNT-011, and the step it contributes to
 * -REGRESSION, pin that wire type so a driver change fails loudly instead of
 * silently; the real-PostgreSQL unit test "int8 aggregates arrive as strings,
 * never BigInt" (`src/infrastructure/database/drizzle/db-query-count.test.ts`)
 * holds the driver half of the contract.
 *
 * Reference: https://support.airtable.com/docs/count-field-overview
 */

/**
 * A project table with one count over its tasks, filtered by `filters`: the
 * shape of a "my open tasks" counter, used to pin that a count may not compare
 * to its reader.
 */
const readerCountApp = (
  countName: string,
  filters: { readonly field: string; readonly operator: string; readonly value: string }
) => ({
  name: 'reader-count',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tasks',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'one-to-many' as const,
          foreignKey: 'project',
        },
        {
          id: 3,
          name: countName,
          type: 'count' as const,
          relationshipField: 'tasks',
          filters,
        },
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'user' as const },
        { id: 3, name: 'reviewer_email', type: 'email' as const },
        {
          id: 4,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
})

/**
 * An office where each employee is assigned at most one workstation: the
 * one-to-one link a migrated base maps a single-record link column to, with a
 * count and a rollup reading through it.
 */
const officeOneToOneCountApp = {
  name: 'office-one-to-one-count',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'workstations',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'monitors', type: 'integer' as const },
      ],
    },
    {
      id: 2,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'workstation',
          type: 'relationship' as const,
          relatedTable: 'workstations',
          relationType: 'one-to-one' as const,
        },
        {
          id: 3,
          name: 'workstation_count',
          type: 'count' as const,
          relationshipField: 'workstation',
        },
      ],
    },
  ],
}

/**
 * An event box office counting each order's lines that are valid OR tickets.
 * The five lines are chosen so the `or` group and the same conditions read as
 * an `and` give different counts: four lines meet at least one condition, two
 * meet both.
 */
const boxOfficeCountApp = {
  name: 'box-office-count',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'lines',
          type: 'relationship' as const,
          relatedTable: 'order_lines',
          relationType: 'one-to-many' as const,
          foreignKey: 'parent_order',
        },
        {
          id: 3,
          name: 'valid_or_ticket_lines',
          type: 'count' as const,
          relationshipField: 'lines',
          filters: {
            or: [
              { field: 'status', operator: 'equals' as const, value: 'valid' },
              { field: 'kind', operator: 'equals' as const, value: 'ticket' },
            ],
          },
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'order_lines',
      fields: [
        {
          id: 1,
          name: 'parent_order',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
        { id: 4, name: 'kind', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** Five lines on order 1: (valid, ticket) twice, (valid, donation), (cancelled, ticket), (cancelled, donation). */
const BOX_OFFICE_COUNT_LINES = `INSERT INTO order_lines (parent_order, amount, status, kind) VALUES
  (1, 10, 'valid', 'ticket'),
  (1, 20, 'valid', 'donation'),
  (1, 40, 'cancelled', 'ticket'),
  (1, 80, 'cancelled', 'donation'),
  (1, 160, 'valid', 'ticket')`

/**
 * A small CRM where companies and contacts are linked MANY-TO-MANY — a contact
 * can sit in several companies' address books — and each company counts its
 * contacts. This is the shape an import from Baserow or Airtable produces: both
 * tables declare the link and name each other as `reciprocalField`.
 *
 * A many-to-many link stores no column on either table; its rows live in a
 * junction table. The count reads the junction table: `contacts` carries no foreign-key column to
 * look for.
 */
const crmReciprocalCountApp = {
  name: 'crm-m2m-count',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'contacts',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-many' as const,
          reciprocalField: 'company',
        },
        { id: 3, name: 'contact_count', type: 'count' as const, relationshipField: 'contacts' },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-many' as const,
          reciprocalField: 'contacts',
        },
      ],
    },
  ],
}

/**
 * The same CRM with the link declared on `companies` only: no reciprocal field,
 * so the contacts table carries nothing that points back. The count must still
 * read through the junction table rather than guess a column named after the
 * relationship (`contacts_for_contact_count.contacts`).
 */
const crmOneSidedCountApp = {
  name: 'crm-m2m-count-one-sided',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'contacts',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-many' as const,
        },
        { id: 3, name: 'contact_count', type: 'count' as const, relationshipField: 'contacts' },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
}

/**
 * The reciprocal CRM as an `app.yaml` plus `seed/` files, for `sovrium seed`.
 * Alice Okonjo works with Acme and Globex, Bob Lindqvist with Acme only, and
 * Initech has nobody yet — so the three counts are 2, 1 and 0.
 */
const CRM_COUNT_CONFIG_YAML = `name: crm-m2m-count-seed
tables:
  - id: 1
    name: companies
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
      - { id: 2, name: contacts, type: relationship, relatedTable: contacts, relationType: many-to-many, reciprocalField: company }
      - { id: 3, name: contact_count, type: count, relationshipField: contacts }
  - id: 2
    name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
      - { id: 2, name: company, type: relationship, relatedTable: companies, relationType: many-to-many, reciprocalField: contacts }
`

const CRM_COUNT_SEEDS = {
  'companies.yaml': `records:
  - key: acme
    fields: { name: Acme Corporation }
  - key: globex
    fields: { name: Globex Industries }
  - key: initech
    fields: { name: Initech }
`,
  'contacts.yaml': `records:
  - key: alice
    fields: { name: Alice Okonjo, company: ['@companies.acme', '@companies.globex'] }
  - key: bob
    fields: { name: Bob Lindqvist, company: ['@companies.acme'] }
`,
}

/**
 * A self-contained project for `sovrium seed` on either engine: the config, its
 * `seed/` directory, and a private database (a SQLite file, or a PostgreSQL
 * database duplicated from the suite's template), plus a reader on it.
 */
const makeSeedProject = async (
  dialect: 'sqlite' | 'postgres',
  config: string,
  seeds: Readonly<Record<string, string>>,
  workerIndex: number
) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-count-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await Promise.all(
    Object.entries(seeds).map(([name, body]) => writeFile(join(dir, 'seed', name), body, 'utf-8'))
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })

  if (dialect === 'postgres') {
    const databaseUrl = await (
      await getTemplateManager()
    ).duplicateTemplate(generateTestDatabaseName({ workerIndex }))
    const pg = await import('pg')
    const client = new pg.default.Client({ connectionString: databaseUrl })
    await client.connect()
    return {
      configPath,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir },
      rows: async (sql: string) => (await client.query(sql)).rows as Record<string, unknown>[],
      cleanup: async () => {
        await client.end()
        await rm(dir, { recursive: true, force: true })
      },
    }
  }

  const dbPath = join(dataDir, 'database.db')
  const sqlite = new SqliteTestManager(dbPath)
  return {
    configPath,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir },
    rows: async (sql: string) => (await sqlite.executeQuery(sql)).rows as Record<string, unknown>[],
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-COUNT: Count Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-COUNT-001: should count number of linked records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with count field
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
                foreignKey: 'project_id',
              },
              {
                id: 4,
                name: 'task_count',
                type: 'count',
                relationshipField: 'tasks',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
      await executeQuery(
        "INSERT INTO tasks (title, project_id) VALUES ('Design mockups', 1), ('Write code', 1), ('Test', 1)"
      )

      // THEN: count field returns number of linked records
      const projectWithCount = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(projectWithCount.task_count).toBe('3')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-002: should return zero when no records are linked',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with count field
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
                name: 'products',
                type: 'relationship',
                relatedTable: 'products',
                relationType: 'one-to-many',
                foreignKey: 'category_id',
              },
              {
                id: 4,
                name: 'product_count',
                type: 'count',
                relationshipField: 'products',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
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
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting category with no products
      await executeQuery("INSERT INTO categories (name) VALUES ('Empty Category')")

      // THEN: count field returns 0, not null
      const emptyCategory = await executeQuery('SELECT * FROM categories WHERE id = 1')
      expect(emptyCategory.product_count).toBe('0')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-003: should auto-update when linked records change',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with count field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'authors',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'books',
                type: 'relationship',
                relatedTable: 'books',
                relationType: 'one-to-many',
                foreignKey: 'author_id',
              },
              {
                id: 4,
                name: 'book_count',
                type: 'count',
                relationshipField: 'books',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'books',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'authors',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting initial data
      await executeQuery("INSERT INTO authors (name) VALUES ('Jane Austen')")
      await executeQuery("INSERT INTO books (title, author_id) VALUES ('Pride and Prejudice', 1)")

      // THEN: initial count is 1
      const initialCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
      expect(initialCount.book_count).toBe('1')

      // WHEN: adding more linked records
      await executeQuery("INSERT INTO books (title, author_id) VALUES ('Sense and Sensibility', 1)")

      // THEN: count updates immediately
      const updatedCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
      expect(updatedCount.book_count).toBe('2')

      // WHEN: removing a linked record
      await executeQuery('DELETE FROM books WHERE id = 1')

      // THEN: count reflects the removal
      const afterDeleteCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
      expect(afterDeleteCount.book_count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-004: should count records for multiple relationship fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with multiple count fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'team_members',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              {
                id: 3,
                name: 'created_tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'created_by',
              },
              {
                id: 4,
                name: 'assigned_tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'assigned_to',
              },
              {
                id: 5,
                name: 'created_task_count',
                type: 'count',
                relationshipField: 'created_tasks',
              },
              {
                id: 6,
                name: 'assigned_task_count',
                type: 'count',
                relationshipField: 'assigned_tasks',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              {
                id: 3,
                name: 'created_by',
                type: 'relationship',
                relatedTable: 'team_members',
                relationType: 'many-to-one',
              },
              {
                id: 4,
                name: 'assigned_to',
                type: 'relationship',
                relatedTable: 'team_members',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO team_members (name) VALUES ('Alice'), ('Bob')")
      await executeQuery(
        "INSERT INTO tasks (title, created_by, assigned_to) VALUES ('Task 1', 1, 2), ('Task 2', 1, 1), ('Task 3', 2, 1)"
      )

      // THEN: Alice created 2 tasks, assigned 2 tasks
      const aliceCounts = await executeQuery('SELECT * FROM team_members WHERE id = 1')
      expect(aliceCounts.created_task_count).toBe('2')
      expect(aliceCounts.assigned_task_count).toBe('2')

      // THEN: Bob created 1 task, assigned 1 task
      const bobCounts = await executeQuery('SELECT * FROM team_members WHERE id = 2')
      expect(bobCounts.created_task_count).toBe('1')
      expect(bobCounts.assigned_task_count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-005: should apply conditions to filter counted records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with conditional count field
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
                foreignKey: 'project_id',
              },
              {
                id: 4,
                name: 'completed_task_count',
                type: 'count',
                relationshipField: 'tasks',
                filters: { field: 'status', operator: 'equals', value: 'completed' },
              },
              {
                id: 5,
                name: 'pending_task_count',
                type: 'count',
                relationshipField: 'tasks',
                filters: { field: 'status', operator: 'equals', value: 'pending' },
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
              {
                id: 4,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data with different statuses
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery(`
        INSERT INTO tasks (title, status, project_id) VALUES
        ('Design', 'completed', 1),
        ('Code', 'completed', 1),
        ('Test', 'pending', 1),
        ('Deploy', 'pending', 1),
        ('Review', 'pending', 1)
      `)

      // THEN: conditional counts filter correctly
      const projectCounts = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(projectCounts.completed_task_count).toBe('2')
      expect(projectCounts.pending_task_count).toBe('3')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-006: should reject count field when relationshipField does not exist in same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Count field referencing non-existent relationship field in same table
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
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
                  name: 'task_count',
                  type: 'count',
                  relationshipField: 'tasks', // References field that doesn't exist in this table
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                {
                  id: 3,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  relationType: 'many-to-one',
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*tasks.*not found|invalid.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-007: should reject count field when relationshipField is not a relationship type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Count field referencing a non-relationship field in same table
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'description', type: 'long-text' }, // Not a relationship field
                {
                  id: 4,
                  name: 'task_count',
                  type: 'count',
                  relationshipField: 'description', // Points to text field in same table, not relationship
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                {
                  id: 3,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  relationType: 'many-to-one',
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*must.*relationship|description.*not.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-008: should resolve FK column via reciprocalField when foreignKey is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Parent table declares its one-to-many side via `reciprocalField`
      //   (NOT `foreignKey`), pointing at the FK column declared on the child.
      //   The count must resolve the FK column from `reciprocalField`,
      //   not from the relationship field's name.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'demandes',
            fields: [
              { id: 1, name: 'titre', type: 'single-line-text' },
              {
                id: 2,
                name: 'factures',
                type: 'relationship',
                relatedTable: 'factures_entries',
                relationType: 'one-to-many',
                // NO `foreignKey` — the FK column lives on the child and is
                // identified by the child's reciprocal relationship field name.
                reciprocalField: 'demande',
              },
              {
                id: 3,
                name: 'facture_count',
                type: 'count',
                relationshipField: 'factures',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'factures_entries',
            fields: [
              { id: 1, name: 'numero', type: 'single-line-text' },
              {
                id: 2,
                name: 'demande',
                type: 'relationship',
                relatedTable: 'demandes',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting one parent and two children linked via the FK column
      await executeQuery("INSERT INTO demandes (titre) VALUES ('Project A')")
      await executeQuery(
        "INSERT INTO factures_entries (demande, numero) VALUES (1, 'F-001'), (1, 'F-002')"
      )

      // THEN: Count resolves the FK column via `reciprocalField` (NOT via the
      //   parent's relationship field name `factures`, which would produce SQL
      //   referencing a non-existent column `factures_entries.factures`).
      const demande = await executeQuery('SELECT * FROM demandes WHERE id = 1')
      expect(demande.facture_count).toBe('2')
    }
  )

  // ============================================================================
  // FK inference for one-to-many
  //
  // INFER when unambiguous, REJECT when not. The two are halves of one contract:
  //   * Exactly one relationship field on the child points back at the parent
  //     -> infer it. This is the common shape.
  //   * Zero or two-or-more candidates -> there is no safe answer, so the config
  //     is REJECTED at validation time, naming the candidates.
  // An explicit `foreignKey` wins, then `reciprocalField`
  // (APP-TABLES-FIELD-TYPES-COUNT-008 above). The parent's relationship field name
  // is the FK column for a `many-to-one` only.
  // ============================================================================
  eachDialect('Count over one-to-many without an explicit foreignKey', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-COUNT-009: should infer the FK column when the child has exactly one relationship back to the parent',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table counting its stock movements over a one-to-many
        // that declares NEITHER `foreignKey` NOR `reciprocalField`. The child
        // has exactly one relationship pointing back at `products`, so the FK
        // column is unambiguous.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'movements',
                    type: 'relationship',
                    relatedTable: 'stock_movements',
                    relationType: 'one-to-many',
                  },
                  {
                    id: 3,
                    name: 'movement_count',
                    type: 'count',
                    relationshipField: 'movements',
                  },
                ],
              },
              {
                id: 2,
                name: 'stock_movements',
                fields: [
                  { id: 1, name: 'units', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'product_id',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: A product is created and two stock movements are recorded
        // against it, so the count has something real to resolve
        const product = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(product.status()).toBe(201)
        const productId = (await product.json()).id

        await request.post('/api/tables/2/records', {
          data: { units: 40, product_id: productId },
        })
        await request.post('/api/tables/2/records', {
          data: { units: 25, product_id: productId },
        })

        // THEN: The table is READABLE and the count is correct.
        const response = await request.get(`/api/tables/1/records/${productId}`)
        expect(response.status()).toBe(200)

        const record = await response.json()
        expect(Number(record.fields.movement_count)).toBe(2)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-COUNT-010: should reject the config when the child has two relationships back to the parent',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: A shipments table whose child references `warehouses` TWICE —
        // once as origin, once as destination. There is no defensible way to
        // guess which of the two the count should traverse, so this is exactly
        // the case inference must refuse rather than pick.
        const ambiguousApp = {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'warehouses',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'shipments',
                  type: 'relationship' as const,
                  relatedTable: 'shipments',
                  relationType: 'one-to-many',
                },
                {
                  id: 3,
                  name: 'shipment_count',
                  type: 'count' as const,
                  relationshipField: 'shipments',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
            {
              id: 2,
              name: 'shipments',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'origin_warehouse',
                  type: 'relationship' as const,
                  relatedTable: 'warehouses',
                  relationType: 'many-to-one',
                },
                {
                  id: 3,
                  name: 'destination_warehouse',
                  type: 'relationship' as const,
                  relatedTable: 'warehouses',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        }

        // WHEN / THEN: The config is REJECTED before the server serves traffic,
        // and the failure names the ambiguity so the author knows to add an
        // explicit `foreignKey`.
        await expect(
          startServerWithSchema(ambiguousApp, { databaseEngine: dialect })
        ).rejects.toThrow(/origin_warehouse[\s\S]*destination_warehouse|foreignKey/i)
      }
    )
  })

  // ==========================================================================
  // The WIRE TYPE of a count column.
  //
  // A count is computed by the generated lookup view as SQL `COUNT(*)` —
  // Postgres `int8`, SQLite INTEGER — and the two dialects deliberately
  // serialise that differently on the way out: Postgres hands the driver a
  // STRING, SQLite a NUMBER. Both are JSON-serialisable scalars and both are
  // what the records API contract admits. A driver that started answering a
  // BigInt instead would be rejected by `formattedFieldValueSchema`, and every
  // read of a table carrying a count field would answer 500 rather than 200.
  //
  // That is why this pin exists: nothing else in the suite fails when the
  // count's wire type changes. The neighbouring assertions all coerce with
  // `Number(...)`, which is exactly the coercion that hides the change.
  //
  // Read over HTTP, not through `executeQuery`. The raw fixture query runs on
  // node-postgres and never touches the app's own driver, so it cannot observe
  // a driver-level type change; only the API path runs the row through the
  // records response schema. Mirrors `rollup.spec.ts`'s `toBe('4')` one layer
  // further out.
  //
  // The relationship declares an EXPLICIT `foreignKey`, deliberately unlike
  // the FK-inference block above. That keeps the number of independent reasons
  // this test can fail on `[postgres]` at exactly one.
  //
  // On `[postgres]` the string comes from the Bun-SQL client's default `int8`
  // decoding; the generated lookup views are the only relations in the schema
  // that emit `int8`, so this is where a BigInt-decoding driver would show, as
  // a 500 carrying `Expected FormattedFieldValue`.
  // ==========================================================================
  eachDialect('Count column wire type', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-COUNT-011: should expose a count as a JSON-serialisable scalar, a string on Postgres and a number on SQLite',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: products counting their stock movements over a one-to-many
        // that declares its foreign key explicitly
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'movements',
                    type: 'relationship',
                    relatedTable: 'stock_movements',
                    relationType: 'one-to-many',
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'movement_count',
                    type: 'count',
                    relationshipField: 'movements',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 2,
                name: 'stock_movements',
                fields: [
                  { id: 1, name: 'units', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'product_id',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'many-to-one',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // WHEN: a product is recorded with two stock movements against it, so
        // the count resolves to a real non-zero value
        await executeQuery("INSERT INTO products (name) VALUES ('Zinc anode 50g')")
        await executeQuery(
          'INSERT INTO stock_movements (units, product_id) VALUES (40, 1), (25, 1)'
        )

        // THEN: an API client reads the count as a scalar of this dialect's
        // documented wire type, whose numeric value is the true count
        const listed = await request.get('/api/tables/products/records')
        expect(listed.status()).toBe(200)

        const records = (await listed.json()).records as {
          fields: { name: string; movement_count: unknown }
        }[]
        const product = records.find((r) => r.fields.name === 'Zinc anode 50g')

        expect(typeof product?.fields.movement_count).toBe(
          dialect === 'postgres' ? 'string' : 'number'
        )
        expect(Number(product?.fields.movement_count)).toBe(2)
      }
    )
  })

  // ==========================================================================
  // A count filtered by an `or` group
  //
  // A group keeps its own operator in the generated SQL: "valid OR ticket" counts a line that is
  // either, never only the lines that are both.
  // ==========================================================================
  eachDialect('a count filtered by an or group', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-COUNT-012: a count filtered by an or group counts every linked record meeting at least one condition',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a box office counting each order's lines that are valid OR tickets
        await startServerWithSchema(boxOfficeCountApp, { databaseEngine: dialect })
        await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")

        // WHEN: the order carries five lines of mixed status and kind
        await executeQuery(BOX_OFFICE_COUNT_LINES)

        // THEN: every line but the cancelled donation is counted — never 2,
        // which is the same group read as AND
        const order = await executeQuery('SELECT valid_or_ticket_lines FROM orders WHERE id = 1')
        expect(Number(order.valid_or_ticket_lines)).toBe(4)
      }
    )
  })

  // ==========================================================================
  // A count through a many-to-many relationship
  //
  // A many-to-many link keeps its rows in a junction table and puts no column
  // on either side, so the count reads the junction table, with or without a reciprocal field. A
  // count through a many-to-one link reads the counting table's own foreign key. The first shape is
  // what an import from Baserow or Airtable produces.
  // ==========================================================================
  eachDialect('a count through a many-to-many or many-to-one relationship', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-COUNT-013: a count through a many-to-many relationship with reciprocal fields counts the links of each record, written from either side',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: companies and contacts linked many-to-many, each table naming
        // the other's field as its reciprocal, and companies counting contacts
        await startServerWithSchema(crmReciprocalCountApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const createCompany = async (data: Record<string, unknown>) => {
          const response = await request.post('/api/tables/companies/records', { data })
          expect(response.status()).toBe(201)
          return String((await response.json()).id)
        }
        const acme = await createCompany({ name: 'Acme Corporation' })
        const globex = await createCompany({ name: 'Globex Industries' })
        await createCompany({ name: 'Initech' })

        // WHEN: two contacts link themselves to companies from the CONTACTS
        // side — Alice to Acme and Globex, Bob to Acme
        const alice = await request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Okonjo', company: [acme, globex] },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Lindqvist', company: [acme] },
        })
        expect(bob.status()).toBe(201)

        // AND: a fourth company links Bob from its OWN side
        await createCompany({ name: 'Umbrella', contacts: [String((await bob.json()).id)] })

        // THEN: the companies table is readable and every count is its number
        // of linked contacts, whichever side wrote the link
        const listed = await request.get('/api/tables/companies/records')
        expect(listed.status()).toBe(200)
        const counts = Object.fromEntries(
          (
            (await listed.json()).records as { fields: { name: string; contact_count: unknown } }[]
          ).map((r) => [r.fields.name, Number(r.fields.contact_count)])
        )
        expect(counts).toEqual({
          'Acme Corporation': 2,
          'Globex Industries': 1,
          Initech: 0,
          Umbrella: 1,
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-COUNT-014: a count through a many-to-many relationship declared on one side only counts the links of each record',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: companies link contacts many-to-many with no reciprocal field
        // on contacts, and count them
        await startServerWithSchema(crmOneSidedCountApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const contactIds: string[] = []
        for (const name of ['Alice Okonjo', 'Bob Lindqvist', 'Chen Wei']) {
          const response = await request.post('/api/tables/contacts/records', { data: { name } })
          expect(response.status()).toBe(201)
          contactIds.push(String((await response.json()).id))
        }

        // WHEN: Acme links all three contacts and Globex links one
        const acme = await request.post('/api/tables/companies/records', {
          data: { name: 'Acme Corporation', contacts: contactIds },
        })
        expect(acme.status()).toBe(201)
        const globex = await request.post('/api/tables/companies/records', {
          data: { name: 'Globex Industries', contacts: [contactIds[2]] },
        })
        expect(globex.status()).toBe(201)

        // THEN: each company reads back with its own count of linked contacts
        const acmeRead = await request.get(
          `/api/tables/companies/records/${(await acme.json()).id}`
        )
        expect(acmeRead.status()).toBe(200)
        expect(Number((await acmeRead.json()).fields.contact_count)).toBe(3)

        const globexRead = await request.get(
          `/api/tables/companies/records/${(await globex.json()).id}`
        )
        expect(globexRead.status()).toBe(200)
        expect(Number((await globexRead.json()).fields.contact_count)).toBe(1)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-COUNT-015: sovrium seed writes many-to-many links under a count and the count reads them',
      { tag: ['@spec', '@domain:tables'] },
      async () => {
        test.setTimeout(90_000)
        // GIVEN: the reciprocal CRM as a project, with seed files linking Alice
        // to Acme and Globex and Bob to Acme by key
        const project = await makeSeedProject(
          dialect,
          CRM_COUNT_CONFIG_YAML,
          CRM_COUNT_SEEDS,
          test.info().workerIndex
        )
        try {
          // WHEN: the project is seeded
          const result = await captureCliCommand('seed', [project.configPath], {
            env: project.env,
            timeout: 60_000,
          })

          // THEN: seeding succeeds — never "seeding failed: no such column"
          // (SQLite) or "column ... does not exist" (PostgreSQL)
          expect(result.stderr).not.toMatch(/no such column|does not exist/)
          expect(result.exitCode).toBe(0)

          // AND: each company counts the contacts the seed linked to it
          const rows = await project.rows('SELECT name, contact_count FROM companies ORDER BY name')
          expect(rows.map((r) => [r.name, Number(r.contact_count)])).toEqual([
            ['Acme Corporation', 2],
            ['Globex Industries', 1],
            ['Initech', 0],
          ])
        } finally {
          await project.cleanup()
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-COUNT-016: a count through a many-to-one relationship counts the one linked record, or none',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: each contact belongs to at most one company (many-to-one) and
        // counts it — the link field a Baserow or Airtable import maps a
        // single-company column to
        await startServerWithSchema(
          {
            name: 'crm-m2o-count',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'companies',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              },
              {
                id: 2,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'company',
                    type: 'relationship',
                    relatedTable: 'companies',
                    relationType: 'many-to-one',
                  },
                  { id: 3, name: 'company_count', type: 'count', relationshipField: 'company' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: Alice is linked to Acme and Bob to no company
        const acme = await request.post('/api/tables/companies/records', {
          data: { name: 'Acme Corporation' },
        })
        expect(acme.status()).toBe(201)
        const alice = await request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Okonjo', company: String((await acme.json()).id) },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Lindqvist' },
        })
        expect(bob.status()).toBe(201)

        // THEN: the contacts table is readable, Alice counts one company and
        // Bob none — never a "no such column" on the companies view
        const listed = await request.get('/api/tables/contacts/records')
        expect(listed.status()).toBe(200)
        const counts = Object.fromEntries(
          (
            (await listed.json()).records as { fields: { name: string; company_count: unknown } }[]
          ).map((r) => [r.fields.name, Number(r.fields.company_count)])
        )
        expect(counts).toEqual({ 'Alice Okonjo': 1, 'Bob Lindqvist': 0 })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-COUNT-017: a count through a one-to-one relationship counts the one linked record, or none',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: each employee is assigned at most one workstation (one-to-one)
        // and counts it — the link field an import maps a one-to-one column to
        await startServerWithSchema(officeOneToOneCountApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: Alice is assigned desk A-12 and Bob no desk
        const desk = await request.post('/api/tables/workstations/records', {
          data: { label: 'Desk A-12', monitors: 2 },
        })
        expect(desk.status()).toBe(201)
        const alice = await request.post('/api/tables/employees/records', {
          data: { name: 'Alice Okonjo', workstation: String((await desk.json()).id) },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/employees/records', {
          data: { name: 'Bob Lindqvist' },
        })
        expect(bob.status()).toBe(201)

        // THEN: the employees table is readable, Alice counts one workstation
        // and Bob none — the one-to-one link is read like a many-to-one
        const listed = await request.get('/api/tables/employees/records')
        expect(listed.status()).toBe(200)
        const counts = Object.fromEntries(
          (
            (await listed.json()).records as {
              fields: { name: string; workstation_count: unknown }
            }[]
          ).map((r) => [r.fields.name, Number(r.fields.workstation_count)])
        )
        expect(counts).toEqual({ 'Alice Okonjo': 1, 'Bob Lindqvist': 0 })
      }
    )
  })

  // ============================================================================
  // A count never names its reader
  // ============================================================================
  //
  // A count is computed once, in the table's view, for every reader alike. A
  // filter comparing to `$currentUser` has no reader to resolve there. So the config is refused
  // when it is read, naming the field, and a per-reader count is written as a view or a page
  // filter.

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-018: a count whose filter compares to $currentUser is refused when the config is read, naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a project counts "my open tasks" by comparing each task's
      // assignee to the signed-in reader, once with equals and once with
      // notEquals
      // WHEN: the server is started with each config
      // THEN: both are refused, and the refusal names the count field and the
      // reader reference it may not compare to
      await expect(
        startServerWithSchema(
          readerCountApp('my_open_task_count', {
            field: 'assignee',
            operator: 'equals',
            value: '$currentUser.id',
          })
        )
      ).rejects.toThrow(/my_open_task_count[\s\S]*\$currentUser/)

      await expect(
        startServerWithSchema(
          readerCountApp('tasks_for_others_count', {
            field: 'assignee',
            operator: 'notEquals',
            value: '$currentUser.id',
          })
        )
      ).rejects.toThrow(/tasks_for_others_count[\s\S]*\$currentUser/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-COUNT-019: sovrium validate refuses a count filtered on $currentUser, naming the field, and still accepts the same count filtered on a literal value',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: two project configs that differ only in the count's filter
      // value, one naming the reader's email, one naming a fixed email
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-count-reader-'))
      try {
        const refusedPath = join(dir, 'reader.json')
        const acceptedPath = join(dir, 'literal.json')
        await writeFile(
          refusedPath,
          JSON.stringify(
            readerCountApp('my_review_count', {
              field: 'reviewer_email',
              operator: 'equals',
              value: '$currentUser.email',
            })
          )
        )
        await writeFile(
          acceptedPath,
          JSON.stringify(
            readerCountApp('ana_review_count', {
              field: 'reviewer_email',
              operator: 'equals',
              value: 'ana.ruiz@example.com',
            })
          )
        )

        // WHEN: sovrium validate reads each config
        const refused = await captureCliCommand('validate', [refusedPath])
        const accepted = await captureCliCommand('validate', [acceptedPath])

        // THEN: the reader reference is refused, naming the field
        expect(refused.exitCode).not.toBe(0)
        expect(`${refused.stdout}\n${refused.stderr}`).toMatch(
          /my_review_count[\s\S]*\$currentUser/
        )
        // AND: the same count compared to a literal value still validates
        expect(accepted.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-COUNT-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-COUNT-REGRESSION: user can complete full count-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        test.setTimeout(150_000)

        // Setup: Create unified schema that supports ALL test steps
        await startServerWithSchema(
          {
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
                    foreignKey: 'project_id',
                  },
                  {
                    id: 4,
                    name: 'task_count',
                    type: 'count',
                    relationshipField: 'tasks',
                  },
                  {
                    id: 5,
                    name: 'completed_task_count',
                    type: 'count',
                    relationshipField: 'tasks',
                    filters: { field: 'status', operator: 'equals', value: 'completed' },
                  },
                  {
                    id: 6,
                    name: 'pending_task_count',
                    type: 'count',
                    relationshipField: 'tasks',
                    filters: { field: 'status', operator: 'equals', value: 'pending' },
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 2,
                name: 'categories',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'products',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'one-to-many',
                    foreignKey: 'category_id',
                  },
                  {
                    id: 4,
                    name: 'product_count',
                    type: 'count',
                    relationshipField: 'products',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 3,
                name: 'products',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'category_id',
                    type: 'relationship',
                    relatedTable: 'categories',
                    relationType: 'many-to-one',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 4,
                name: 'authors',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'books',
                    type: 'relationship',
                    relatedTable: 'books',
                    relationType: 'one-to-many',
                    foreignKey: 'author_id',
                  },
                  {
                    id: 4,
                    name: 'book_count',
                    type: 'count',
                    relationshipField: 'books',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 5,
                name: 'books',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'authors',
                    relationType: 'many-to-one',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 6,
                name: 'team_members',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'created_tasks',
                    type: 'relationship',
                    relatedTable: 'tasks',
                    relationType: 'one-to-many',
                    foreignKey: 'created_by',
                  },
                  {
                    id: 4,
                    name: 'assigned_tasks',
                    type: 'relationship',
                    relatedTable: 'tasks',
                    relationType: 'one-to-many',
                    foreignKey: 'assigned_to',
                  },
                  {
                    id: 5,
                    name: 'created_task_count',
                    type: 'count',
                    relationshipField: 'created_tasks',
                  },
                  {
                    id: 6,
                    name: 'assigned_task_count',
                    type: 'count',
                    relationshipField: 'assigned_tasks',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 7,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'status', type: 'single-line-text' },
                  {
                    id: 4,
                    name: 'project_id',
                    type: 'relationship',
                    relatedTable: 'projects',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 5,
                    name: 'created_by',
                    type: 'relationship',
                    relatedTable: 'team_members',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 6,
                    name: 'assigned_to',
                    type: 'relationship',
                    relatedTable: 'team_members',
                    relationType: 'many-to-one',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-001: Counts number of linked records', async () => {
          await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
          await executeQuery(
            "INSERT INTO tasks (title, project_id) VALUES ('Design mockups', 1), ('Write code', 1), ('Test', 1)"
          )
          const projectWithCount = await executeQuery('SELECT * FROM projects WHERE id = 1')
          // Dialect-agnostic numeric coercion: pg returns COUNT(*) as a string,
          // SQLite returns it as a number. Number(x) handles both shapes.
          expect(Number(projectWithCount.task_count)).toBe(3)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-011: A count reaches an API client as a JSON-serialisable scalar', async () => {
          // The step above coerces with `Number(...)` and so cannot see the
          // count's wire type — and it reads through `executeQuery`, which runs
          // on node-postgres rather than the app's own driver. Read the same row
          // over HTTP, where the response passes through the records schema and
          // a driver answering a BigInt would surface as a 500.
          const listed = await request.get('/api/tables/projects/records')
          expect(listed.status()).toBe(200)

          const records = (await listed.json()).records as {
            fields: { name: string; task_count: unknown }
          }[]
          const project = records.find((r) => r.fields.name === 'Website Redesign')

          expect(typeof project?.fields.task_count).toBe(
            dialect === 'postgres' ? 'string' : 'number'
          )
          expect(Number(project?.fields.task_count)).toBe(3)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-002: Returns zero when no records are linked', async () => {
          await executeQuery("INSERT INTO categories (name) VALUES ('Empty Category')")
          const emptyCategory = await executeQuery('SELECT * FROM categories WHERE id = 1')
          expect(Number(emptyCategory.product_count)).toBe(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-003: Auto-updates when linked records change', async () => {
          await executeQuery("INSERT INTO authors (name) VALUES ('Jane Austen')")
          await executeQuery(
            "INSERT INTO books (title, author_id) VALUES ('Pride and Prejudice', 1)"
          )
          const initialCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
          expect(Number(initialCount.book_count)).toBe(1)
          await executeQuery(
            "INSERT INTO books (title, author_id) VALUES ('Sense and Sensibility', 1)"
          )
          const updatedCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
          expect(Number(updatedCount.book_count)).toBe(2)
          await executeQuery('DELETE FROM books WHERE id = 1')
          const afterDeleteCount = await executeQuery('SELECT * FROM authors WHERE id = 1')
          expect(Number(afterDeleteCount.book_count)).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-004: Counts records for multiple relationship fields', async () => {
          await executeQuery("INSERT INTO team_members (name) VALUES ('Alice'), ('Bob')")
          await executeQuery(
            "INSERT INTO tasks (title, created_by, assigned_to) VALUES ('Task 1', 1, 2), ('Task 2', 1, 1), ('Task 3', 2, 1)"
          )
          const aliceCounts = await executeQuery('SELECT * FROM team_members WHERE id = 1')
          expect(Number(aliceCounts.created_task_count)).toBe(2)
          expect(Number(aliceCounts.assigned_task_count)).toBe(2)
          const bobCounts = await executeQuery('SELECT * FROM team_members WHERE id = 2')
          expect(Number(bobCounts.created_task_count)).toBe(1)
          expect(Number(bobCounts.assigned_task_count)).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-005: Applies conditions to filter counted records', async () => {
          await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
          await executeQuery(`
            INSERT INTO tasks (title, status, project_id) VALUES
            ('Design', 'completed', 2),
            ('Code', 'completed', 2),
            ('Test', 'pending', 2),
            ('Deploy', 'pending', 2),
            ('Review', 'pending', 2)
          `)
          const projectCounts = await executeQuery('SELECT * FROM projects WHERE id = 2')
          expect(Number(projectCounts.completed_task_count)).toBe(2)
          expect(Number(projectCounts.pending_task_count)).toBe(3)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-006: Rejects count field when relationshipField does not exist', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'projects',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'name', type: 'single-line-text' },
                      { id: 3, name: 'task_count', type: 'count', relationshipField: 'tasks' },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                  {
                    id: 2,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'title', type: 'single-line-text' },
                      {
                        id: 3,
                        name: 'project_id',
                        type: 'relationship',
                        relatedTable: 'projects',
                        relationType: 'many-to-one',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*tasks.*not found|invalid.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-007: Rejects count field when relationshipField is not a relationship type', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'projects',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'name', type: 'single-line-text' },
                      { id: 3, name: 'description', type: 'long-text' },
                      {
                        id: 4,
                        name: 'task_count',
                        type: 'count',
                        relationshipField: 'description',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                  {
                    id: 2,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'title', type: 'single-line-text' },
                      {
                        id: 3,
                        name: 'project_id',
                        type: 'relationship',
                        relatedTable: 'projects',
                        relationType: 'many-to-one',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*must.*relationship|description.*not.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-018: a count whose filter compares to $currentUser is refused when the config is read, naming the field', async () => {
          await expect(
            startServerWithSchema(
              readerCountApp('my_open_task_count', {
                field: 'assignee',
                operator: 'equals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/my_open_task_count[\s\S]*\$currentUser/)
          await expect(
            startServerWithSchema(
              readerCountApp('tasks_for_others_count', {
                field: 'assignee',
                operator: 'notEquals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/tasks_for_others_count[\s\S]*\$currentUser/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-019: sovrium validate refuses a count filtered on $currentUser, naming the field, and accepts it on a literal value', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-count-reader-'))
          try {
            const refusedPath = join(dir, 'reader.json')
            const acceptedPath = join(dir, 'literal.json')
            await writeFile(
              refusedPath,
              JSON.stringify(
                readerCountApp('my_review_count', {
                  field: 'reviewer_email',
                  operator: 'equals',
                  value: '$currentUser.email',
                })
              )
            )
            await writeFile(
              acceptedPath,
              JSON.stringify(
                readerCountApp('ana_review_count', {
                  field: 'reviewer_email',
                  operator: 'equals',
                  value: 'ana.ruiz@example.com',
                })
              )
            )
            const refused = await captureCliCommand('validate', [refusedPath])
            const accepted = await captureCliCommand('validate', [acceptedPath])
            expect(refused.exitCode).not.toBe(0)
            expect(`${refused.stdout}\n${refused.stderr}`).toMatch(
              /my_review_count[\s\S]*\$currentUser/
            )
            expect(accepted.exitCode).toBe(0)
          } finally {
            await rm(dir, { recursive: true, force: true })
          }
        })

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-008: Resolves FK column via reciprocalField when foreignKey is omitted', async () => {
          // Standalone server fixture — this shape (one-to-many
          // declared via reciprocalField) is structurally distinct from the
          // foreignKey-based shape used everywhere else in this regression and
          // requires its own schema. Unique table names avoid the
          // migration system's destructive-op guard (the DB is reused across
          // server restarts within a single test, so renaming columns on
          // existing tables triggers a refuse-to-drop error).
          //
          // Skipped on SQLite: this test step exercises the schema-swap path
          // (`startServerWithSchema` on a different schema against the reused
          // DB), which on SQLite triggers a `FOREIGN KEY constraint failed`
          // error during the destructive migration because earlier steps left
          // FK-referenced rows in `tasks`/`books`/etc. The recip resolver is
          // already covered on Postgres by the same step here.
          if (dialect === 'sqlite') {
            return
          }
          // The earlier steps' rows belong to an app this step replaces; a boot
          // refuses to drop populated tables the config no longer declares.
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app-recip-count',
              tables: [
                {
                  id: 10,
                  name: 'recip_demandes',
                  fields: [
                    { id: 1, name: 'titre', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'factures',
                      type: 'relationship',
                      relatedTable: 'recip_factures_entries',
                      relationType: 'one-to-many',
                      reciprocalField: 'demande',
                    },
                    {
                      id: 3,
                      name: 'facture_count',
                      type: 'count',
                      relationshipField: 'factures',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 11,
                  name: 'recip_factures_entries',
                  fields: [
                    { id: 1, name: 'numero', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'demande',
                      type: 'relationship',
                      relatedTable: 'recip_demandes',
                      relationType: 'many-to-one',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery("INSERT INTO recip_demandes (titre) VALUES ('Project A')")
          await executeQuery(
            "INSERT INTO recip_factures_entries (demande, numero) VALUES (1, 'F-001'), (1, 'F-002')"
          )
          const demande = await executeQuery('SELECT * FROM recip_demandes WHERE id = 1')
          expect(Number(demande.facture_count)).toBe(2)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-COUNT-FK-INFERENCE-REGRESSION ──
        {
          const { productId } =
            await test.step('APP-TABLES-FIELD-TYPES-COUNT-FK-INFERENCE-REGRESSION: developer counts linked records without declaring a foreignKey', async () => {
              // GIVEN: A products table counting stock movements over a one-to-many
              // that declares neither `foreignKey` nor `reciprocalField`
              await startServerWithSchema(
                {
                  name: 'test-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [
                    {
                      id: 1,
                      name: 'products',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'movements',
                          type: 'relationship',
                          relatedTable: 'stock_movements',
                          relationType: 'one-to-many',
                        },
                        {
                          id: 3,
                          name: 'movement_count',
                          type: 'count',
                          relationshipField: 'movements',
                        },
                      ],
                    },
                    {
                      id: 2,
                      name: 'stock_movements',
                      fields: [
                        { id: 1, name: 'units', type: 'integer', required: true },
                        {
                          id: 2,
                          name: 'product_id',
                          type: 'relationship',
                          relatedTable: 'products',
                          relationType: 'many-to-one',
                        },
                      ],
                    },
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()

              const productId = (
                await (
                  await request.post('/api/tables/1/records', { data: { name: 'Zinc anode 50g' } })
                ).json()
              ).id
              return { productId }
            })

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-009: the table is readable and counts correctly', async () => {
            await request.post('/api/tables/2/records', {
              data: { units: 40, product_id: productId },
            })
            await request.post('/api/tables/2/records', {
              data: { units: 25, product_id: productId },
            })

            const response = await request.get(`/api/tables/1/records/${productId}`)
            expect(response.status()).toBe(200)
            expect(Number((await response.json()).fields.movement_count)).toBe(2)
          })

          // LAST: this step asserts a boot is REFUSED, which leaves the test with
          // no running server. Nothing above can run after it.
          await test.step('APP-TABLES-FIELD-TYPES-COUNT-010: an ambiguous two-relationship child is rejected at boot', async () => {
            // `shipments` references `warehouses` TWICE -- once as origin, once as
            // destination. There is no defensible way to guess which the count should
            // traverse, so this is exactly the case inference must refuse rather than
            // pick.
            await expect(
              startServerWithSchema(
                {
                  name: 'test-app',
                  tables: [
                    {
                      id: 1,
                      name: 'warehouses',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                        {
                          id: 2,
                          name: 'shipments',
                          type: 'relationship' as const,
                          relatedTable: 'shipments',
                          relationType: 'one-to-many',
                        },
                        {
                          id: 3,
                          name: 'shipment_count',
                          type: 'count' as const,
                          relationshipField: 'shipments',
                        },
                      ],
                    },
                    {
                      id: 2,
                      name: 'shipments',
                      fields: [
                        {
                          id: 1,
                          name: 'reference',
                          type: 'single-line-text' as const,
                          required: true,
                        },
                        {
                          id: 2,
                          name: 'origin_warehouse',
                          type: 'relationship' as const,
                          relatedTable: 'warehouses',
                          relationType: 'many-to-one',
                        },
                        {
                          id: 3,
                          name: 'destination_warehouse',
                          type: 'relationship' as const,
                          relatedTable: 'warehouses',
                          relationType: 'many-to-one',
                        },
                      ],
                    },
                  ],
                },
                { databaseEngine: dialect }
              )
            ).rejects.toThrow(/origin_warehouse[\s\S]*destination_warehouse|foreignKey/i)
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-COUNT-012: A count filtered by an or group counts every record meeting at least one condition', async () => {
          await startServerWithSchema(boxOfficeCountApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")
          await executeQuery(BOX_OFFICE_COUNT_LINES)
          const order = await executeQuery('SELECT valid_or_ticket_lines FROM orders WHERE id = 1')
          expect(Number(order.valid_or_ticket_lines)).toBe(4)
        })

        // ── Story: an imported CRM counts its contacts through a many-to-many link ──
        {
          const countsOf = async (path: string, field: string) =>
            Object.fromEntries(
              (
                (await (await request.get(path)).json()).records as {
                  fields: Record<string, unknown>
                }[]
              ).map((r) => [r.fields.name, Number(r.fields[field])])
            )

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-013: a reciprocal many-to-many count counts links written from either side', async () => {
            await startServerWithSchema(crmReciprocalCountApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const createCompany = async (data: Record<string, unknown>) => {
              const response = await request.post('/api/tables/companies/records', { data })
              expect(response.status()).toBe(201)
              return String((await response.json()).id)
            }
            const acme = await createCompany({ name: 'Acme Corporation' })
            const globex = await createCompany({ name: 'Globex Industries' })
            await createCompany({ name: 'Initech' })
            const alice = await request.post('/api/tables/contacts/records', {
              data: { name: 'Alice Okonjo', company: [acme, globex] },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/contacts/records', {
              data: { name: 'Bob Lindqvist', company: [acme] },
            })
            expect(bob.status()).toBe(201)
            await createCompany({ name: 'Umbrella', contacts: [String((await bob.json()).id)] })
            expect(await countsOf('/api/tables/companies/records', 'contact_count')).toEqual({
              'Acme Corporation': 2,
              'Globex Industries': 1,
              Initech: 0,
              Umbrella: 1,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-014: a one-sided many-to-many count counts the links of each record', async () => {
            await startServerWithSchema(crmOneSidedCountApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const contactIds: string[] = []
            for (const name of ['Alice Okonjo', 'Bob Lindqvist', 'Chen Wei']) {
              const response = await request.post('/api/tables/contacts/records', {
                data: { name },
              })
              expect(response.status()).toBe(201)
              contactIds.push(String((await response.json()).id))
            }
            const acme = await request.post('/api/tables/companies/records', {
              data: { name: 'Acme Corporation', contacts: contactIds },
            })
            expect(acme.status()).toBe(201)
            const globex = await request.post('/api/tables/companies/records', {
              data: { name: 'Globex Industries', contacts: [contactIds[2]] },
            })
            expect(globex.status()).toBe(201)
            expect(await countsOf('/api/tables/companies/records', 'contact_count')).toEqual({
              'Acme Corporation': 3,
              'Globex Industries': 1,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-016: a many-to-one count counts the one linked record, or none', async () => {
            await startServerWithSchema(
              {
                name: 'crm-m2o-count',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'companies',
                    fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                  },
                  {
                    id: 2,
                    name: 'contacts',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'company',
                        type: 'relationship',
                        relatedTable: 'companies',
                        relationType: 'many-to-one',
                      },
                      { id: 3, name: 'company_count', type: 'count', relationshipField: 'company' },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            const acme = await request.post('/api/tables/companies/records', {
              data: { name: 'Acme Corporation' },
            })
            expect(acme.status()).toBe(201)
            const alice = await request.post('/api/tables/contacts/records', {
              data: { name: 'Alice Okonjo', company: String((await acme.json()).id) },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/contacts/records', {
              data: { name: 'Bob Lindqvist' },
            })
            expect(bob.status()).toBe(201)
            expect(await countsOf('/api/tables/contacts/records', 'company_count')).toEqual({
              'Alice Okonjo': 1,
              'Bob Lindqvist': 0,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-017: a one-to-one count counts the one linked record, or none', async () => {
            await startServerWithSchema(officeOneToOneCountApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const desk = await request.post('/api/tables/workstations/records', {
              data: { label: 'Desk A-12', monitors: 2 },
            })
            expect(desk.status()).toBe(201)
            const alice = await request.post('/api/tables/employees/records', {
              data: { name: 'Alice Okonjo', workstation: String((await desk.json()).id) },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/employees/records', {
              data: { name: 'Bob Lindqvist' },
            })
            expect(bob.status()).toBe(201)
            expect(await countsOf('/api/tables/employees/records', 'workstation_count')).toEqual({
              'Alice Okonjo': 1,
              'Bob Lindqvist': 0,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-COUNT-015: sovrium seed writes many-to-many links under a count and the count reads them', async () => {
            const project = await makeSeedProject(
              dialect,
              CRM_COUNT_CONFIG_YAML,
              CRM_COUNT_SEEDS,
              test.info().workerIndex
            )
            try {
              const result = await captureCliCommand('seed', [project.configPath], {
                env: project.env,
                timeout: 60_000,
              })
              expect(result.stderr).not.toMatch(/no such column|does not exist/)
              expect(result.exitCode).toBe(0)
              const rows = await project.rows(
                'SELECT name, contact_count FROM companies ORDER BY name'
              )
              expect(rows.map((r) => [r.name, Number(r.contact_count)])).toEqual([
                ['Acme Corporation', 2],
                ['Globex Industries', 1],
                ['Initech', 0],
              ])
            } finally {
              await project.cleanup()
            }
          })
        }
      }
    )
  })
})
