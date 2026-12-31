/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * The indexes the engine derived on `table` from how the app reads it, as
 * PostgreSQL defines them, in name order. Derived indexes are the only ones
 * named `sovrium_…`, so every other index of the table is left out.
 */
const derivedIndexes = async (
  executeQuery: ExecuteQueryFn,
  table: string
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT indexdef FROM pg_indexes WHERE tablename = $1 AND indexname LIKE 'sovrium\\_%' ORDER BY indexname`,
      [table]
    )
  ).rows.map((row) => String(row.indexdef))

/**
 * The indexes of `table` PostgreSQL may use, in name order. On PostgreSQL a
 * server builds some of them once it answers (the command-search word index
 * among them), so a spec reads this with `expect.poll` until the set is whole.
 */
const usableIndexNames = async (
  executeQuery: ExecuteQueryFn,
  table: string
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT c.relname AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = $1::regclass AND i.indisvalid ORDER BY c.relname`,
      [table]
    )
  ).rows.map((row) => String(row.name))

/** The index named `name`, with its catalogue identity and whether it is usable yet. */
const indexState = async (executeQuery: ExecuteQueryFn, name: string) =>
  (
    await executeQuery(
      `SELECT c.oid::int AS oid, i.indisvalid AS valid
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1`,
      [name]
    )
  ).rows as ReadonlyArray<{ oid: number; valid: boolean }>

/** Statements building or dropping a derived index that a session is running now. */
const derivedIndexStatementsRunning = async (executeQuery: ExecuteQueryFn) =>
  Number(
    (
      await executeQuery(
        `SELECT count(*)::int AS running FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND state <> 'idle'
            AND query ~* '^(CREATE|DROP) INDEX' AND query LIKE '%sovrium\\_%'`
      )
    ).rows[0]?.running ?? 0
  )

/** The `CREATE INDEX` PostgreSQL reports for a derived b-tree index over `columns`. */
const derived = (table: string, columns: readonly string[]): string =>
  `CREATE INDEX sovrium_${table}_${columns.join('_')} ON public.${table} USING btree (${columns.join(', ')})`

/** An order desk: a reference, a status, a region, when the order was placed and its total. */
const orderFields = [
  { id: 1, name: 'reference', type: 'single-line-text', required: true },
  { id: 2, name: 'status', type: 'single-select', options: ['open', 'paid', 'shipped'] },
  { id: 3, name: 'region', type: 'single-line-text' },
  { id: 4, name: 'placed_at', type: 'datetime' },
  { id: 5, name: 'total', type: 'decimal' },
  { id: 6, name: 'note', type: 'long-text' },
] as const

/**
 * E2E Tests for Table Indexes
 *
 * Source: src/domain/models/app/tables/index.ts
 *
 * Validation Approach:
 * - Database assertions (executeQuery fixture)
 * - PostgreSQL index behavior (btree, GIN, UNIQUE)
 * - Index metadata verification via pg_indexes
 * - Query performance and constraint enforcement
 */

/** A view keeping the records of one value of `field` (`suffix` tells a second view on it apart). */
const oneFieldView = (field: string, suffix = '') => ({
  id: `by_${field}${suffix}`,
  name: `By ${field}${suffix}`,
  filters: { field, operator: 'equals', value: 'x' },
})

/** The order desk with one view, focused on `field`. */
const orderDeskReading = (field: 'status' | 'region') => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: orderFields,
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'focus',
          name: 'Focus',
          filters: { field, operator: 'equals', value: 'open' },
        },
      ],
    },
  ],
})

/** The order desk of an app upgraded from an `indexed` status, reading the status and the region once `readsStatus`. */
const upgradedOrderDesk = (readsStatus: boolean) => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: orderFields,
      permissions: { read: 'all' as const },
      views: readsStatus
        ? [
            {
              id: 'open',
              name: 'Open',
              filters: { field: 'status', operator: 'equals', value: 'open' },
            },
            {
              id: 'north',
              name: 'North',
              filters: { field: 'region', operator: 'equals', value: 'north' },
            },
          ]
        : [],
    },
  ],
})

/** The order desk still declaring the removed `indexes`, with `index` its only entry. */
const withIndexes = (index: object) =>
  ({
    name: 'order-desk',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: orderFields,
        indexes: [index],
        permissions: { read: 'all' },
      },
    ],
  }) as never

/**
 * The order desk read by status, and, once `withLog`, a status log whose table
 * name spells the derived index of that read: `sovrium_orders_status`. An app
 * may name its tables `sovrium_…` (only a unique rule's `name` is refused that
 * prefix), so the engine must step its index around the table.
 */
const orderDeskWithStatusLog = (withLog: boolean) => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: orderFields,
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'open',
          name: 'Open',
          filters: { field: 'status', operator: 'equals', value: 'open' },
        },
      ],
    },
    ...(withLog
      ? [
          {
            id: 2,
            name: 'sovrium_orders_status',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'changed_to', type: 'single-line-text' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ]
      : []),
  ],
})

/** The derived index of `orders` over its status, under the name that steps around the table. */
const steppedStatusIndex = /^sovrium_orders_status_[0-9a-f]{8}$/

/** Users, looked up by their email in the "Find by email" view. */
const usersTable = {
  id: 1,
  name: 'users',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'email', type: 'email' },
  ],
  permissions: { read: 'all' },
  views: [
    {
      id: 'find_by_email',
      name: 'Find by email',
      filters: { field: 'email', operator: 'equals', value: 'alice@example.com' },
    },
  ],
} as const

/** Contacts, one family kept by last name and sorted by first name in "The Smiths". */
const contactsTable = {
  id: 2,
  name: 'contacts',
  fields: [
    { id: 1, name: 'first_name', type: 'single-line-text' },
    { id: 2, name: 'last_name', type: 'single-line-text' },
    { id: 3, name: 'phone', type: 'phone-number' },
  ],
  permissions: { read: 'all' },
  views: [
    {
      id: 'the_smiths',
      name: 'The Smiths',
      filters: { field: 'last_name', operator: 'equals', value: 'Smith' },
      sorts: [{ field: 'first_name', direction: 'asc' }],
    },
  ],
} as const

/** Accounts whose username is declared unique. */
const accountsTable = {
  id: 3,
  name: 'accounts',
  fields: [
    { id: 1, name: 'username', type: 'single-line-text', unique: true },
    { id: 2, name: 'email', type: 'email' },
  ],
  permissions: { read: 'all' },
} as const

/** A log nothing reads: no view, page, row rule or retention. */
const logsTable = {
  id: 4,
  name: 'logs',
  fields: [
    { id: 1, name: 'message', type: 'long-text' },
    { id: 2, name: 'created_at', type: 'created-at' },
  ],
  permissions: { read: 'all' },
} as const

/** Products, read by SKU, by category and by price in three views. */
const productsTable = {
  id: 5,
  name: 'products',
  fields: [
    { id: 1, name: 'sku', type: 'single-line-text' },
    { id: 2, name: 'name', type: 'single-line-text' },
    { id: 3, name: 'category', type: 'single-line-text' },
    { id: 4, name: 'price', type: 'decimal' },
  ],
  permissions: { read: 'all' },
  views: [
    {
      id: 'by_sku',
      name: 'By SKU',
      filters: { field: 'sku', operator: 'equals', value: 'SKU-001' },
    },
    {
      id: 'stationery',
      name: 'Stationery',
      filters: { field: 'category', operator: 'equals', value: 'Stationery' },
    },
    {
      id: 'under_50',
      name: 'Under 50',
      filters: { field: 'price', operator: 'lessThan', value: 50 },
    },
  ],
} as const

/** Meetings listed by their start in the "Upcoming" view. */
const meetingsTable = {
  id: 6,
  name: 'meetings',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'starts_at', type: 'datetime' },
  ],
  permissions: { read: 'all' },
  views: [{ id: 'upcoming', name: 'Upcoming', sorts: [{ field: 'starts_at', direction: 'asc' }] }],
} as const

/** Tenant accounts: a username is unique within a tenant among its active accounts. */
const tenantUsersTable = {
  id: 7,
  name: 'tenant_users',
  fields: [
    { id: 1, name: 'tenant_id', type: 'integer' },
    { id: 2, name: 'username', type: 'single-line-text' },
    { id: 3, name: 'active', type: 'checkbox' },
  ],
  unique: [
    {
      fields: ['tenant_id', 'username'],
      where: 'active = true',
      name: 'uq_tenant_users_active_username',
    },
  ],
  permissions: { read: 'all' },
} as const

/** Articles whose content is searched by its words. */
const articlesTable = {
  id: 8,
  name: 'articles',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'content', type: 'long-text', fullTextSearch: true },
  ],
  permissions: { read: 'all' },
} as const

/** Newsletter subscribers, their email unique, listed by country. */
const subscribersTable = {
  id: 9,
  name: 'subscribers',
  fields: [
    { id: 1, name: 'email', type: 'email', required: true, unique: true },
    { id: 2, name: 'country', type: 'single-line-text' },
  ],
  permissions: { read: 'all' },
  views: [
    {
      id: 'in_france',
      name: 'In France',
      filters: { field: 'country', operator: 'equals', value: 'FR' },
    },
  ],
} as const

/** An app holding the given tables. */
const appOf = <T extends object>(name: string, table: T) => ({ name, tables: [table] }) as const

const userDirectory = appOf('user-directory', usersTable)
const addressBook = appOf('address-book', contactsTable)
const accountBook = appOf('account-book', accountsTable)
const logBook = appOf('log-book', logsTable)
const catalogue = appOf('catalogue', productsTable)
const meetingCalendar = appOf('meeting-calendar', meetingsTable)
const tenantAccounts = appOf('tenant-accounts', tenantUsersTable)
const knowledgeBase = appOf('knowledge-base', articlesTable)
const newsletter = appOf('newsletter', subscribersTable)

/**
 * A user directory with a unique rule over `fields`, under `name` when given,
 * and a second rule over `secondFields` under the same name when given.
 */
const usersUniqueOn = (
  fields: readonly string[],
  name?: string,
  secondFields?: readonly string[]
) =>
  ({
    name: 'user-directory',
    tables: [
      {
        id: 1,
        name: 'users',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email' },
          { id: 3, name: 'phone', type: 'phone-number' },
        ],
        unique: [fields, ...(secondFields === undefined ? [] : [secondFields])].map(
          (ruleFields) => ({ fields: ruleFields, ...(name === undefined ? {} : { name }) })
        ),
        permissions: { read: 'all' },
      },
    ],
  }) as const

test.describe('US-TABLES-TABLE-INDEXES: Configure Database Indexes', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-TABLES-INDEXES-001: should index the field a view looks a record up by, so a look-up by that value is served by it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a user directory whose "Find by email" view looks a user up by
      // their email address, and which declares no index anywhere
      await startServerWithSchema(userDirectory)
      await executeQuery(
        `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', 'bob@example.com'), ('Charlie', 'charlie@example.com')`
      )

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'users')

      // THEN: the table holds one derived index, over the email
      expect(indexes).toEqual([derived('users', ['email'])])

      // AND: a look-up by email answers the user
      const result = await executeQuery(`SELECT name FROM users WHERE email = 'alice@example.com'`)
      expect(result.rows).toEqual([{ name: 'Alice' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-002: should index the last name a view filters on then the first name it sorts by in one composite index, serving both look-ups',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an address book whose "The Smiths" view keeps one family,
      // sorted by first name
      await startServerWithSchema(addressBook)
      await executeQuery(
        `INSERT INTO contacts (first_name, last_name, phone) VALUES ('Alice', 'Smith', '555-1111'), ('Bob', 'Smith', '555-2222'), ('Alice', 'Jones', '555-3333')`
      )

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'contacts')

      // THEN: one composite index leads with the last name, then the first name
      expect(indexes).toEqual([derived('contacts', ['last_name', 'first_name'])])

      // AND: a look-up by last name answers both Smiths
      const lastNameLookup = await executeQuery(
        `SELECT first_name FROM contacts WHERE last_name = 'Smith' ORDER BY first_name`
      )
      expect(lastNameLookup.rows).toEqual([{ first_name: 'Alice' }, { first_name: 'Bob' }])

      // AND: a look-up by both names answers the one contact
      const bothColumnsLookup = await executeQuery(
        `SELECT phone FROM contacts WHERE last_name = 'Smith' AND first_name = 'Alice'`
      )
      expect(bothColumnsLookup.rows).toEqual([{ phone: '555-1111' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-003: should refuse a second record holding the value of a field declared unique, through the unique index the engine makes for it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: accounts whose username is declared unique
      await startServerWithSchema(accountBook)
      await executeQuery(
        `INSERT INTO accounts (username, email) VALUES ('alice123', 'alice@example.com')`
      )

      // WHEN: the app has started
      const unique = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'accounts' AND indexname = 'accounts_username_key'`
      )

      // THEN: the username is held by a unique index over the live accounts
      expect(unique.rows).toEqual([
        {
          indexdef:
            'CREATE UNIQUE INDEX accounts_username_key ON public.accounts USING btree (username) WHERE (deleted_at IS NULL)',
        },
      ])
      // AND: no derived index repeats it
      expect(await derivedIndexes(executeQuery, 'accounts')).toEqual([])

      // AND: a second account with the same username is refused
      await expect(
        executeQuery(
          `INSERT INTO accounts (username, email) VALUES ('alice123', 'duplicate@example.com')`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint "accounts_username_key"/)

      // AND: a different username is accepted
      const result = await executeQuery(
        `INSERT INTO accounts (username, email) VALUES ('bob456', 'bob@example.com') RETURNING username`
      )
      expect(result.rows).toEqual([{ username: 'bob456' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-004: should give a table nothing reads only the indexes the engine always makes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a log table no view, page, row rule or retention reads
      await startServerWithSchema(logBook)
      await executeQuery(
        `INSERT INTO logs (message, created_at) VALUES ('Log 1', NOW()), ('Log 2', NOW())`
      )

      // WHEN: the app has started, and finished the indexes it builds once it answers

      // THEN: the table holds its primary key, the index on the trash date and
      // the command-search word index, and no derived index
      await expect
        .poll(() => usableIndexNames(executeQuery, 'logs'), { timeout: 30_000 })
        .toEqual([expect.stringMatching(/^cs_fts_/), 'idx_logs_deleted_at', 'logs_pkey'])
      expect(await derivedIndexes(executeQuery, 'logs')).toEqual([])
    }
  )

  test(
    'APP-TABLES-INDEXES-005: should give each of several views reading a different field its own index, each serving its look-up',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a catalogue whose views look a product up by SKU, keep one
      // category, and keep the products under 50
      await startServerWithSchema(catalogue)
      await executeQuery(
        `INSERT INTO products (sku, name, category, price) VALUES ('SKU-001', 'Headphones', 'Electronics', 99.99), ('SKU-002', 'Notebook', 'Stationery', 4.5)`
      )

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'products')

      // THEN: three indexes, one per field a view reads
      expect(indexes).toEqual([
        derived('products', ['category']),
        derived('products', ['price']),
        derived('products', ['sku']),
      ])

      // AND: each look-up answers on its own
      const bySku = await executeQuery(`SELECT name FROM products WHERE sku = 'SKU-001'`)
      expect(bySku.rows).toEqual([{ name: 'Headphones' }])
      const byCategory = await executeQuery(
        `SELECT name FROM products WHERE category = 'Stationery'`
      )
      expect(byCategory.rows).toEqual([{ name: 'Notebook' }])
      const cheap = await executeQuery(`SELECT name FROM products WHERE price < 50`)
      expect(cheap.rows).toEqual([{ name: 'Notebook' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-006: should index the timestamp a view sorts by, serving ORDER BY and range queries on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a meeting calendar whose "Upcoming" view lists the meetings by
      // their start
      await startServerWithSchema(meetingCalendar)
      await executeQuery(
        `INSERT INTO meetings (title, starts_at) VALUES ('Kick-off', '2024-01-01 10:00:00'), ('Review', '2024-01-02 10:00:00'), ('Retro', '2024-01-03 10:00:00')`
      )

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'meetings')

      // THEN: the start time is indexed
      expect(indexes).toEqual([derived('meetings', ['starts_at'])])

      // AND: a range query and an ORDER BY on it answer
      const rangeQuery = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM meetings WHERE starts_at > '2024-01-01'`
      )
      expect(rangeQuery.rows).toEqual([{ count: 3 }])
      const latest = await executeQuery(
        `SELECT title FROM meetings ORDER BY starts_at DESC LIMIT 1`
      )
      expect(latest.rows).toEqual([{ title: 'Retro' }])
      const filterAndOrder = await executeQuery(
        `SELECT title FROM meetings WHERE starts_at >= '2024-01-02' ORDER BY starts_at ASC`
      )
      expect(filterAndOrder.rows).toEqual([{ title: 'Review' }, { title: 'Retro' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-007: should hold a unique rule with a condition only within each tenant and among the records meeting it, under its declared name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: tenant accounts whose username is unique within a tenant among
      // its active accounts, a rule named uq_tenant_users_active_username
      await startServerWithSchema(tenantAccounts)
      await executeQuery(
        `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', true), (2, 'alice', true)`
      )

      // WHEN: the app has started
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_tenant_users_active_username'`
      )

      // THEN: the rule is a unique index over the tenant and the username,
      // partial on the condition
      expect(String(index.rows[0]?.indexdef)).toMatch(
        /^CREATE UNIQUE INDEX uq_tenant_users_active_username ON public\.tenant_users USING btree \(tenant_id, username\) WHERE .*active = true/
      )

      // AND: the same username in another tenant is accepted
      const sameUsername = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM tenant_users WHERE username = 'alice'`
      )
      expect(sameUsername.rows).toEqual([{ count: 2 }])

      // AND: a second active alice in tenant 1 is refused
      await expect(
        executeQuery(
          `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', true)`
        )
      ).rejects.toThrow(
        /duplicate key value violates unique constraint "uq_tenant_users_active_username"/
      )

      // AND: an inactive alice in tenant 1 is accepted, the rule not holding for her
      const inactive = await executeQuery(
        `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', false) RETURNING username`
      )
      expect(inactive.rows).toEqual([{ username: 'alice' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-008: should give a field searched by its words a GIN word index, serving full-text queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a knowledge base whose article content is searched by its words
      await startServerWithSchema(knowledgeBase)
      await executeQuery(
        `INSERT INTO articles (title, content) VALUES ('PostgreSQL Tutorial', 'Learn about database indexes'), ('Python Guide', 'Introduction to Python programming')`
      )

      // WHEN: the app has started
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_articles_content_fulltext'`
      )

      // THEN: the content has a GIN index over its words
      expect(index.rows).toHaveLength(1)
      expect(String(index.rows[0]?.indexdef)).toMatch(
        /^CREATE INDEX idx_articles_content_fulltext ON public\.articles USING gin \(to_tsvector\(.*content/
      )

      // AND: a full-text query on one word answers the article holding it
      const search = await executeQuery(
        `SELECT title FROM articles WHERE to_tsvector('english', content) @@ to_tsquery('english', 'database')`
      )
      expect(search.rows).toEqual([{ title: 'PostgreSQL Tutorial' }])

      // AND: a query on either of two words answers both
      const multiWordSearch = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM articles WHERE to_tsvector('english', content) @@ to_tsquery('english', 'programming | database')`
      )
      expect(multiWordSearch.rows).toEqual([{ count: 2 }])
    }
  )

  // ============================================================================
  // Phase: Error Configuration Validation Tests (009-010)
  // ============================================================================

  test(
    'APP-TABLES-INDEXES-009: should refuse a unique rule naming a field the table does not have, naming the rule and the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: users whose unique rule names a tenant_id the table does not have
      // WHEN: the app starts
      // THEN: it is refused, naming the rule by its position and the missing field
      await expect(startServerWithSchema(usersUniqueOn(['tenant_id', 'email']))).rejects.toThrow(
        'Unique constraint unique[0] (fields: tenant_id, email) references non-existent field "tenant_id"'
      )
    }
  )

  test(
    'APP-TABLES-INDEXES-010: should refuse two unique rules of one table under the same name, naming the name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: users whose two unique rules, one on the name and the email,
      // one on the name and the phone, both take the name uq_users_contact
      // WHEN: the app starts
      // THEN: it is refused at validation, naming the name both rules take,
      // rather than building one index and silently dropping the other rule
      await expect(
        startServerWithSchema(
          usersUniqueOn(['name', 'email'], 'uq_users_contact', ['name', 'phone'])
        )
      ).rejects.toThrow(/uq_users_contact/)
    }
  )

  test(
    'APP-TABLES-014: should list each index the engine derived in pg_indexes, under its table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a newsletter whose subscribers are listed by country, their
      // email declared unique
      await startServerWithSchema(newsletter)

      // WHEN: the database's catalogue of indexes is read
      const index = await executeQuery(
        `SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_subscribers_country'`
      )

      // THEN: the index derived from the view is listed, under its table
      expect(index.rows).toEqual([
        { indexname: 'sovrium_subscribers_country', tablename: 'subscribers' },
      ])
    }
  )

  // ============================================================================
  // Derived indexes: the engine indexes what the app reads (DEC-1621 A1)
  // ============================================================================

  test(
    'APP-TABLES-INDEXES-011: should give a table one index over the field a view filters on, then the field it sorts by',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an order desk whose "Open orders" view keeps the open orders,
      // newest first, and declares no index anywhere
      await startServerWithSchema({
        name: 'order-desk',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: orderFields,
            permissions: { read: 'all' },
            views: [
              {
                id: 'open_orders',
                name: 'Open orders',
                filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
                sorts: [{ field: 'placed_at', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'orders')

      // THEN: the table holds exactly one derived index, over the status then
      // the date the view sorts by, and none over the fields no read compares
      expect(indexes).toEqual([derived('orders', ['status', 'placed_at'])])
    }
  )

  test(
    'APP-TABLES-INDEXES-012: should index the fields a page data source filters on and sorts by, and the field a record page looks a record up by',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a page listing the northern orders newest first, bound to the
      // table without a view, and a record page addressing an order by its
      // reference
      await startServerWithSchema({
        name: 'order-desk',
        tables: [{ id: 1, name: 'orders', fields: orderFields, permissions: { read: 'all' } }],
        pages: [
          {
            id: '1',
            name: 'north',
            path: '/north',
            meta: { lang: 'en-GB', title: 'Northern orders', description: 'Orders of the north' },
            components: [
              {
                type: 'list',
                props: { id: 'north-orders' },
                dataSource: {
                  table: 'orders',
                  filter: [{ field: 'region', operator: 'eq', value: 'north' }],
                  sort: [{ field: 'placed_at', direction: 'desc' }],
                },
                children: [{ type: 'text', content: '$record.reference' }],
              },
            ],
          },
          {
            id: '2',
            name: 'order',
            path: '/orders/:reference',
            meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
            dataSource: { table: 'orders', mode: 'single', param: 'reference' },
            components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
          },
        ],
      })

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'orders')

      // THEN: one index serves the list (region then date), one the record page
      expect(indexes).toEqual([
        derived('orders', ['reference']),
        derived('orders', ['region', 'placed_at']),
      ])
    }
  )

  test(
    'APP-TABLES-INDEXES-013: should index the field a row rule compares and the field retention reads, created_at when retention names none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: messages readable only when their visibility is public or team,
      // kept 30 days after they were received, and events kept a week after
      // they were created
      await startServerWithSchema({
        name: 'inbox',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'messages',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'visibility',
                type: 'single-select',
                options: ['public', 'team', 'private'],
              },
              { id: 3, name: 'received_at', type: 'datetime' },
            ],
            permissions: { read: 'authenticated' },
            rowLevelPermissions: {
              read: { when: { field: 'visibility', operator: 'in', value: ['public', 'team'] } },
            },
            retention: { field: 'received_at', days: 30 },
          },
          {
            id: 2,
            name: 'events',
            fields: [{ id: 1, name: 'kind', type: 'single-line-text' }],
            permissions: { read: 'authenticated' },
            retention: { days: 7 },
          },
        ],
      })

      // WHEN: the app has started
      const messages = await derivedIndexes(executeQuery, 'messages')
      const events = await derivedIndexes(executeQuery, 'events')

      // THEN: the row rule's field and the retention field are each indexed
      expect(messages).toEqual([
        derived('messages', ['received_at']),
        derived('messages', ['visibility']),
      ])
      // AND: retention with no field reads the creation date
      expect(events).toEqual([derived('events', ['created_at'])])
    }
  )

  test(
    'APP-TABLES-INDEXES-014: should leave unindexed a field compared only by a text match, a long text, and the fields of an or group',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a guide library whose views search titles by part of a word or
      // by their start, filter a long text, and keep the drafts or the
      // archived guides in one or group, beside a "Live" view on the state
      await startServerWithSchema({
        name: 'guides',
        tables: [
          {
            id: 1,
            name: 'guides',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'body', type: 'long-text' },
              {
                id: 3,
                name: 'state',
                type: 'single-select',
                options: ['draft', 'live', 'archived'],
              },
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'about_setup',
                name: 'About setup',
                filters: { field: 'title', operator: 'contains', value: 'setup' },
              },
              {
                id: 'starting_with_how',
                name: 'How-to guides',
                filters: { field: 'title', operator: 'startsWith', value: 'How' },
              },
              {
                id: 'mentions_backup',
                name: 'Mentions backups',
                filters: { field: 'body', operator: 'equals', value: 'backup' },
              },
              {
                id: 'live',
                name: 'Live',
                filters: { field: 'state', operator: 'equals', value: 'live' },
              },
              {
                id: 'not_live',
                name: 'Not live',
                filters: {
                  or: [
                    { field: 'state', operator: 'equals', value: 'draft' },
                    { field: 'state', operator: 'equals', value: 'archived' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'guides')

      // THEN: only the "Live" view, an equality on the state, gives the table
      // an index; none of the other reads does
      expect(indexes).toEqual([derived('guides', ['state'])])
    }
  )

  test(
    'APP-TABLES-INDEXES-015: should give no second index to a read another index already serves',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an order desk whose reference is unique, a view looking an
      // order up by reference, the "Open orders" view (status, newest first),
      // an "Open" view on status alone, and a page reading exactly what the
      // "Open orders" view reads
      await startServerWithSchema({
        name: 'order-desk',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text', required: true, unique: true },
              ...orderFields.slice(1),
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'by_reference',
                name: 'By reference',
                filters: { field: 'reference', operator: 'equals', value: 'ORD-1001' },
              },
              {
                id: 'open_orders',
                name: 'Open orders',
                filters: { field: 'status', operator: 'equals', value: 'open' },
                sorts: [{ field: 'placed_at', direction: 'desc' }],
              },
              {
                id: 'open',
                name: 'Open',
                filters: { field: 'status', operator: 'equals', value: 'open' },
              },
            ],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'open',
            path: '/open',
            meta: { lang: 'en-GB', title: 'Open orders', description: 'The open orders' },
            components: [
              {
                type: 'list',
                props: { id: 'open-orders' },
                dataSource: {
                  table: 'orders',
                  filter: [{ field: 'status', operator: 'eq', value: 'open' }],
                  sort: [{ field: 'placed_at', direction: 'desc' }],
                },
                children: [{ type: 'text', content: '$record.reference' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'orders')

      // THEN: the unique reference needs no derived index, the status-only
      // view is served by the composite, and the page shares that composite
      expect(indexes).toEqual([derived('orders', ['status', 'placed_at'])])
    }
  )

  test(
    'APP-TABLES-INDEXES-016: should index the field a view groups by, and a range-filtered field when the view neither sorts nor groups',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a board view grouping the orders by status and keeping those
      // above 100, and a "Large orders" view keeping those above 500
      await startServerWithSchema({
        name: 'order-desk',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: orderFields,
            permissions: { read: 'all' },
            views: [
              {
                id: 'board',
                name: 'Board',
                filters: { field: 'total', operator: 'greaterThan', value: 100 },
                groupBy: { field: 'status' },
              },
              {
                id: 'large',
                name: 'Large orders',
                filters: { field: 'total', operator: 'greaterThan', value: 500 },
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      const indexes = await derivedIndexes(executeQuery, 'orders')

      // THEN: the board reads by its group, the large orders by their total
      expect(indexes).toEqual([derived('orders', ['status']), derived('orders', ['total'])])
    }
  )

  test(
    'APP-TABLES-INDEXES-017: should keep at most eight derived indexes on a table, those serving the most reads first',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a support desk with ten one-field views, the language and the
      // source each read by a second view as well
      const fieldNames = [
        'priority',
        'category',
        'assignee',
        'queue',
        'channel',
        'region',
        'product',
        'severity',
        'language',
        'source',
      ] as const
      await startServerWithSchema({
        name: 'support-desk',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: fieldNames.map((name, index) => ({
              id: index + 1,
              name,
              type: 'single-line-text' as const,
            })),
            permissions: { read: 'all' },
            views: [
              ...fieldNames.map((field) => oneFieldView(field)),
              oneFieldView('language', '_again'),
              oneFieldView('source', '_again'),
            ],
          },
        ],
      })

      // WHEN: the app has started, and built the indexes it builds once it answers

      // THEN: eight indexes: the two fields read twice, then the first six by
      // declaration; product and severity, read once and declared later, wait
      await expect
        .poll(async () => [...(await derivedIndexes(executeQuery, 'tickets'))].sort(), {
          timeout: 30_000,
        })
        .toEqual(
          ['priority', 'category', 'assignee', 'queue', 'channel', 'region', 'language', 'source']
            .map((field) => derived('tickets', [field]))
            .sort()
        )
    }
  )

  test(
    'APP-TABLES-INDEXES-018: should keep an index made by hand and drop a derived index no read needs any more, when the config changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk read by status, and an index the operator made by
      // hand on the total
      await startServerWithSchema(orderDeskReading('status'))
      expect(await derivedIndexes(executeQuery, 'orders')).toEqual([derived('orders', ['status'])])
      await executeQuery('CREATE INDEX hand_orders_total ON orders (total)')

      // WHEN: the view now reads the region, and the app restarts on the same database
      await startServerWithSchema(orderDeskReading('region'))

      // THEN: the status index the engine made is gone, the region one is there
      expect(await derivedIndexes(executeQuery, 'orders')).toEqual([derived('orders', ['region'])])
      // AND: the operator's own index is untouched
      const hand = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'hand_orders_total'`
      )
      expect(hand.rows).toEqual([
        { indexdef: 'CREATE INDEX hand_orders_total ON public.orders USING btree (total)' },
      ])
    }
  )

  test(
    'APP-TABLES-INDEXES-019: should use an existing index over exactly the fields a read needs instead of building a second one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an order desk upgraded from a version where the status was
      // declared indexed, which left idx_orders_status on the database
      await startServerWithSchema(upgradedOrderDesk(false))
      await executeQuery('CREATE INDEX idx_orders_status ON orders (status)')
      const before = await executeQuery(
        `SELECT oid::text AS oid FROM pg_class WHERE relname = 'idx_orders_status'`
      )

      // WHEN: the app now reads the orders by status, and by region, and restarts
      await startServerWithSchema(upgradedOrderDesk(true))

      // THEN: the region gets its derived index, the status none beside the earlier one
      expect(await derivedIndexes(executeQuery, 'orders')).toEqual([derived('orders', ['region'])])
      // AND: the earlier index is the very same one, not rebuilt
      const after = await executeQuery(
        `SELECT oid::text AS oid FROM pg_class WHERE relname = 'idx_orders_status'`
      )
      expect(after.rows).toEqual(before.rows)
    }
  )

  test(
    'APP-TABLES-INDEXES-020: should derive the same composite index on SQLite',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the "Open orders" view on the order desk, served from SQLite
      await startServerWithSchema(
        {
          name: 'order-desk',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: orderFields,
              permissions: { read: 'all' },
              views: [
                {
                  id: 'open_orders',
                  name: 'Open orders',
                  filters: { field: 'status', operator: 'equals', value: 'open' },
                  sorts: [{ field: 'placed_at', direction: 'desc' }],
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )

      // WHEN: the app has started
      const indexes = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\' ORDER BY name`
      )
      const columns = await executeQuery(
        `SELECT name FROM pragma_index_info('sovrium_orders_status_placed_at') ORDER BY seqno`
      )

      // THEN: one derived index, over the status then the date
      expect(indexes.rows).toEqual([{ name: 'sovrium_orders_status_placed_at' }])
      expect(columns.rows).toEqual([{ name: 'status' }, { name: 'placed_at' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-021: should refuse a table declaring indexes, naming views for a read and unique for a unique entry',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an order desk still declaring an index on its status

      // WHEN: the app starts
      // THEN: it is refused, the sentence saying the engine derives indexes from views
      await expect(
        startServerWithSchema(withIndexes({ name: 'idx_orders_status', fields: ['status'] }))
      ).rejects.toThrow(/`indexes` has been removed[\s\S]*view/)

      // WHEN: the index was a unique one
      // THEN: the sentence points to `unique`, keeping the name and the condition
      await expect(
        startServerWithSchema(
          withIndexes({ name: 'uq_orders_reference', fields: ['reference'], unique: true })
        )
      ).rejects.toThrow(/`indexes` has been removed[\s\S]*`unique`[\s\S]*`name`/)
    }
  )

  test(
    'APP-TABLES-INDEXES-022: should answer on PostgreSQL before its indexes are built, and build an index waiting on an open transaction once it ends',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: an order desk already running on PostgreSQL, with one order and
      // nothing reading the orders yet
      const orders = {
        id: 1,
        name: 'orders',
        fields: orderFields,
        permissions: { read: 'all' as const },
      }
      const first = await startServerWithSchema(
        { name: 'order-desk', tables: [orders] },
        { mode: 'spawn' }
      )
      await executeQuery(
        `INSERT INTO orders (reference, status, region, placed_at) VALUES ('ORD-1001', 'open', 'north', '2026-11-02T09:30:00Z')`
      )
      // AND: an analyst's report is reading the orders under one snapshot and
      // has not ended, so a concurrent index build on the orders must wait for it
      const analyst = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const report = await analyst.connect()
      try {
        await report.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
        await report.query('SELECT count(*) FROM orders')

        // WHEN: the app restarts on the same database with a page listing the
        // northern orders newest first, which wants an index over region then date
        await startServerWithSchema(
          {
            name: 'order-desk',
            tables: [orders],
            pages: [
              {
                id: '1',
                name: 'north',
                path: '/north',
                meta: {
                  lang: 'en-GB',
                  title: 'Northern orders',
                  description: 'Orders of the north',
                },
                components: [
                  {
                    type: 'list',
                    props: { id: 'north-orders' },
                    dataSource: {
                      table: 'orders',
                      filter: [{ field: 'region', operator: 'eq', value: 'north' }],
                      sort: [{ field: 'placed_at', direction: 'desc' }],
                    },
                    children: [{ type: 'text', content: '$record.reference' }],
                  },
                ],
              },
            ],
          },
          { mode: 'spawn' }
        )

        // THEN: the server answers its health check and a read of the orders
        // while the analyst's report is still open
        expect((await request.get('/api/health')).status()).toBe(200)
        const read = await request.get('/api/tables/orders/records')
        expect(read.status()).toBe(200)
        expect(await read.text()).toContain('ORD-1001')

        // AND: the index is still being built after the server answered, its
        // build waiting on the analyst's report rather than given up
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT count(*)::int AS waiting FROM pg_stat_activity
                     WHERE query ILIKE 'CREATE INDEX CONCURRENTLY%sovrium_orders_region_placed_at%'
                       AND wait_event_type = 'Lock'`
                )
              ).rows[0]?.waiting,
            { timeout: 15_000 }
          )
          .toBe(1)
        const building = await executeQuery(
          `SELECT count(*)::int AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
             WHERE c.relname = 'sovrium_orders_region_placed_at' AND i.indisvalid`
        )
        expect(building.rows[0]?.valid).toBe(0)

        // WHEN: the report ends
        await report.query('COMMIT')
      } finally {
        report.release()
        await analyst.end()
      }

      // THEN: without a restart, the index over region then date exists and is valid
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                   WHERE c.relname = 'sovrium_orders_region_placed_at'`
              )
            ).rows,
          { timeout: 30_000 }
        )
        .toEqual([{ valid: true }])
      expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
        derived('orders', ['region', 'placed_at']),
      ])
    }
  )

  test(
    'APP-TABLES-INDEXES-023: should give a read its index under another name when a table of the app already spells the derived one, on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk read by status, and a status log table named
      // sovrium_orders_status, both declared in the config the app first starts on

      // WHEN: the app starts on PostgreSQL
      await startServerWithSchema(orderDeskWithStatusLog(true))

      // THEN: the status log is a table that keeps its records
      const logged = await executeQuery(
        `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid') RETURNING changed_to`
      )
      expect(logged.rows).toEqual([{ changed_to: 'paid' }])
      // AND: the orders still get their status index, under a name of its own
      await expect
        .poll(async () =>
          (
            await executeQuery(
              `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'`
            )
          ).rows.map((row) => ({
            name: String(row.indexname),
            columns: String(row.indexdef).replace(/^.* USING btree /, ''),
          }))
        )
        .toEqual([{ name: expect.stringMatching(steppedStatusIndex), columns: '(status)' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-024: should give a read its index under another name when a table of the app already spells the derived one, on SQLite',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk read by status, and a status log table named
      // sovrium_orders_status, both declared in the config the app first starts on

      // WHEN: the app starts on SQLite
      await startServerWithSchema(orderDeskWithStatusLog(true), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })

      // THEN: the status log is a table that keeps its records
      await executeQuery(
        `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid')`
      )
      const logged = await executeQuery(`SELECT changed_to FROM sovrium_orders_status`)
      expect(logged.rows).toEqual([{ changed_to: 'paid' }])
      // AND: the orders still get their status index, under a name of its own
      const indexes = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
      )
      expect(indexes.rows).toEqual([{ name: expect.stringMatching(steppedStatusIndex) }])
      const columns = await executeQuery(
        `SELECT name FROM pragma_index_info('${String(indexes.rows[0]?.name)}') ORDER BY seqno`
      )
      expect(columns.rows).toEqual([{ name: 'status' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-025: should start when a table added to the app takes the name of an index the engine derived earlier, on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk read by status has run on PostgreSQL, so the
      // engine derived the index sovrium_orders_status
      await startServerWithSchema(orderDeskWithStatusLog(false))
      await expect
        .poll(async () => derivedIndexes(executeQuery, 'orders'))
        .toEqual([derived('orders', ['status'])])

      // WHEN: a status log table named sovrium_orders_status is added, and the
      // app restarts on the same database
      await startServerWithSchema(orderDeskWithStatusLog(true))

      // THEN: the app started, and the status log is a table that keeps its records
      const logged = await executeQuery(
        `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid') RETURNING changed_to`
      )
      expect(logged.rows).toEqual([{ changed_to: 'paid' }])
      // AND: the orders still get their status index, now under a name of its own
      await expect
        .poll(async () =>
          (
            await executeQuery(
              `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'`
            )
          ).rows.map((row) => ({
            name: String(row.indexname),
            columns: String(row.indexdef).replace(/^.* USING btree /, ''),
          }))
        )
        .toEqual([{ name: expect.stringMatching(steppedStatusIndex), columns: '(status)' }])
    }
  )

  test(
    'APP-TABLES-INDEXES-026: should start when a table added to the app takes the name of an index the engine derived earlier, on SQLite',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk read by status has run on SQLite, so the engine
      // derived the index sovrium_orders_status
      await startServerWithSchema(orderDeskWithStatusLog(false), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })
      const first = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
      )
      expect(first.rows).toEqual([{ name: 'sovrium_orders_status' }])

      // WHEN: a status log table named sovrium_orders_status is added, and the
      // app restarts on the same database
      await startServerWithSchema(orderDeskWithStatusLog(true), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })

      // THEN: the app started, and the status log is a table that keeps its records
      await executeQuery(
        `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid')`
      )
      const logged = await executeQuery(`SELECT changed_to FROM sovrium_orders_status`)
      expect(logged.rows).toEqual([{ changed_to: 'paid' }])
      // AND: the orders still get their status index, now under a name of its own
      const indexes = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
      )
      expect(indexes.rows).toEqual([{ name: expect.stringMatching(steppedStatusIndex) }])
      const columns = await executeQuery(
        `SELECT name FROM pragma_index_info('${String(indexes.rows[0]?.name)}') ORDER BY seqno`
      )
      expect(columns.rows).toEqual([{ name: 'status' }])
    }
  )

  // ============================================================================
  // 027 — two servers of one deployment starting together on PostgreSQL
  //
  // A second server reading the catalogue while the first builds a derived
  // index sees that index as not usable yet. Taken for a cut-off build, it
  // would be dropped (a drop that waits for the first build, then removes the
  // finished index) and built again: two builds, a moment with no index, and
  // the second server's work held for the whole of the first build. A server
  // leaves an index another server is building to that server, and goes on
  // with its other tables. The orders come before the customers in the config,
  // so the customers index is built while the orders build waits only if the
  // second server did not wait on the orders.
  // ============================================================================

  test(
    'APP-TABLES-INDEXES-027: should leave a derived index another server of the deployment is building to that server, build the indexes of its other tables meanwhile, and end with the one index the first server built, on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, startPeerServer, executeQuery, request }) => {
      // GIVEN: an order desk on PostgreSQL with a view of the northern orders
      // and a view of the customers of Lyon, each served by its derived index
      const orderDesk = {
        name: 'order-desk',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: orderFields,
            permissions: { read: 'all' as const },
            views: [oneFieldView('region')],
          },
          {
            id: 2,
            name: 'customers',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'city', type: 'single-line-text' as const },
            ],
            permissions: { read: 'all' as const },
            views: [oneFieldView('city')],
          },
        ],
      }
      const first = await startServerWithSchema(orderDesk, { mode: 'spawn' })
      await executeQuery(
        `INSERT INTO orders (reference, status, region, placed_at) VALUES ('ORD-2001', 'open', 'north', '2026-11-03T10:15:00Z')`
      )
      await executeQuery(`INSERT INTO customers (full_name, city) VALUES ('Ines Duarte', 'Lyon')`)
      await expect
        .poll(
          async () => [
            ...(await indexState(executeQuery, 'sovrium_orders_region')).map((i) => i.valid),
            ...(await indexState(executeQuery, 'sovrium_customers_city')).map((i) => i.valid),
          ],
          { timeout: 30_000 }
        )
        .toEqual([true, true])
      // AND: both indexes are gone, as after an upgrade that derives them
      await executeQuery(`DROP INDEX sovrium_orders_region`)
      await executeQuery(`DROP INDEX sovrium_customers_city`)
      // AND: an agent's transaction holds an uncommitted edit of an order, so a
      // build on the orders waits for it, while a build on the customers does not
      const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const edit = await agent.connect()
      let buildingOid: number | undefined
      try {
        await edit.query('BEGIN')
        await edit.query(`UPDATE orders SET region = region WHERE reference = 'ORD-2001'`)

        // AND: the app restarted on the same database and configuration, its
        // build of the orders index begun and waiting
        await startServerWithSchema(orderDesk, { mode: 'spawn' })
        await expect
          .poll(
            async () =>
              (await indexState(executeQuery, 'sovrium_orders_region')).map((i) => i.valid),
            { timeout: 15_000 }
          )
          .toEqual([false])
        buildingOid = (await indexState(executeQuery, 'sovrium_orders_region'))[0]?.oid

        // WHEN: a second server of the same deployment starts on the same database
        const second = await startPeerServer()

        // THEN: it answers its health check and a read of the customers at once
        expect((await second.request.get('/api/health')).status()).toBe(200)
        const read = await second.request.get('/api/tables/customers/records')
        expect(read.status()).toBe(200)
        expect(await read.text()).toContain('Ines Duarte')
        // AND: while the orders build still waits, the customers end with their
        // index over the city: the second server did not wait on the orders
        await expect
          .poll(
            async () =>
              (await indexState(executeQuery, 'sovrium_customers_city')).map((i) => i.valid),
            { timeout: 30_000 }
          )
          .toEqual([true])
        // AND: the orders index the first server is building is still there, the
        // same one, neither dropped nor replaced
        expect(await indexState(executeQuery, 'sovrium_orders_region')).toEqual([
          { oid: buildingOid, valid: false },
        ])

        // WHEN: the agent's edit ends
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        await agent.end()
      }

      // THEN: once no derived index is being built or dropped any more, the
      // orders carry the one index the first server built, never dropped and
      // built a second time
      await expect
        .poll(
          async () => ({
            orders: await indexState(executeQuery, 'sovrium_orders_region'),
            running: await derivedIndexStatementsRunning(executeQuery),
          }),
          { timeout: 30_000 }
        )
        .toEqual({ orders: [{ oid: buildingOid, valid: true }], running: 0 })
      expect(await derivedIndexes(executeQuery, 'orders')).toEqual([derived('orders', ['region'])])
      expect(await derivedIndexes(executeQuery, 'customers')).toEqual([
        derived('customers', ['city']),
      ])
      // AND: the first server still reads the orders
      const orderRead = await request.get('/api/tables/orders/records')
      expect(orderRead.status()).toBe(200)
      expect(await orderRead.text()).toContain('ORD-2001')
    }
  )

  // ============================================================================
  // @regression test - one boot serves every scenario that reads its own table
  // (001-008, 011-017, APP-TABLES-014); the refusal, the config changes on one
  // database (018, 019, 025) and a first start with a table named like the
  // derived index (023) boot their own on PostgreSQL, and so does the restart
  // answering before its index is built (022, two spawned boots) and the
  // second server leaving an index the first is building (027, two spawned
  // boots and a peer); on SQLite, 020 and 026 share one database and 024
  // takes a fresh one. Seventeen boots and a peer.
  // ============================================================================

  test(
    'APP-TABLES-INDEXES-REGRESSION: user can complete full database indexes workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, startPeerServer, executeQuery, request }) => {
      test.setTimeout(300_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      const ticketFields = [
        'priority',
        'category',
        'assignee',
        'queue',
        'channel',
        'region',
        'product',
        'severity',
        'language',
        'source',
      ] as const

      // ── Boot 1: one app, each scenario reading a table of its own ──

      await resetPublicSchema()
      await startServerWithSchema({
        name: 'indexes-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          usersTable,
          contactsTable,
          accountsTable,
          logsTable,
          productsTable,
          meetingsTable,
          tenantUsersTable,
          articlesTable,
          subscribersTable,
          {
            id: 10,
            name: 'orders',
            fields: orderFields,
            permissions: { read: 'all' },
            views: [
              {
                id: 'open_orders',
                name: 'Open orders',
                filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
                sorts: [{ field: 'placed_at', direction: 'desc' }],
              },
            ],
          },
          { id: 11, name: 'shipments', fields: orderFields, permissions: { read: 'all' } },
          {
            id: 12,
            name: 'messages',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'visibility',
                type: 'single-select',
                options: ['public', 'team', 'private'],
              },
              { id: 3, name: 'received_at', type: 'datetime' },
            ],
            permissions: { read: 'authenticated' },
            rowLevelPermissions: {
              read: { when: { field: 'visibility', operator: 'in', value: ['public', 'team'] } },
            },
            retention: { field: 'received_at', days: 30 },
          },
          {
            id: 13,
            name: 'events',
            fields: [{ id: 1, name: 'kind', type: 'single-line-text' }],
            permissions: { read: 'authenticated' },
            retention: { days: 7 },
          },
          {
            id: 14,
            name: 'guides',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'body', type: 'long-text' },
              {
                id: 3,
                name: 'state',
                type: 'single-select',
                options: ['draft', 'live', 'archived'],
              },
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'about_setup',
                name: 'About setup',
                filters: { field: 'title', operator: 'contains', value: 'setup' },
              },
              {
                id: 'mentions_backup',
                name: 'Mentions backups',
                filters: { field: 'body', operator: 'equals', value: 'backup' },
              },
              {
                id: 'live',
                name: 'Live',
                filters: { field: 'state', operator: 'equals', value: 'live' },
              },
              {
                id: 'not_live',
                name: 'Not live',
                filters: {
                  or: [
                    { field: 'state', operator: 'equals', value: 'draft' },
                    { field: 'state', operator: 'equals', value: 'archived' },
                  ],
                },
              },
            ],
          },
          {
            id: 15,
            name: 'invoices',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text', required: true, unique: true },
              ...orderFields.slice(1),
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'by_reference',
                name: 'By reference',
                filters: { field: 'reference', operator: 'equals', value: 'ORD-1001' },
              },
              {
                id: 'open_invoices',
                name: 'Open invoices',
                filters: { field: 'status', operator: 'equals', value: 'open' },
                sorts: [{ field: 'placed_at', direction: 'desc' }],
              },
              oneFieldView('status'),
            ],
          },
          {
            id: 16,
            name: 'quotes',
            fields: orderFields,
            permissions: { read: 'all' },
            views: [
              {
                id: 'board',
                name: 'Board',
                filters: { field: 'total', operator: 'greaterThan', value: 100 },
                groupBy: { field: 'status' },
              },
              {
                id: 'large',
                name: 'Large quotes',
                filters: { field: 'total', operator: 'greaterThan', value: 500 },
              },
            ],
          },
          {
            id: 17,
            name: 'tickets',
            fields: ticketFields.map((name, index) => ({
              id: index + 1,
              name,
              type: 'single-line-text' as const,
            })),
            permissions: { read: 'all' },
            views: [
              ...ticketFields.map((field) => oneFieldView(field)),
              oneFieldView('language', '_again'),
              oneFieldView('source', '_again'),
            ],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'north',
            path: '/north',
            meta: { lang: 'en-GB', title: 'Northern shipments', description: 'Shipments north' },
            components: [
              {
                type: 'list',
                props: { id: 'north-shipments' },
                dataSource: {
                  table: 'shipments',
                  filter: [{ field: 'region', operator: 'eq', value: 'north' }],
                  sort: [{ field: 'placed_at', direction: 'desc' }],
                },
                children: [{ type: 'text', content: '$record.reference' }],
              },
            ],
          },
          {
            id: '2',
            name: 'shipment',
            path: '/shipments/:reference',
            meta: { lang: 'en-GB', title: 'Shipment', description: 'One shipment' },
            dataSource: { table: 'shipments', mode: 'single', param: 'reference' },
            components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
          },
          {
            id: '3',
            name: 'open',
            path: '/open',
            meta: { lang: 'en-GB', title: 'Open invoices', description: 'The open invoices' },
            components: [
              {
                type: 'list',
                props: { id: 'open-invoices' },
                dataSource: {
                  table: 'invoices',
                  filter: [{ field: 'status', operator: 'eq', value: 'open' }],
                  sort: [{ field: 'placed_at', direction: 'desc' }],
                },
                children: [{ type: 'text', content: '$record.reference' }],
              },
            ],
          },
        ],
      })

      await test.step('APP-TABLES-INDEXES-001: A view looking a user up by email indexes the email', async () => {
        await executeQuery(
          `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', 'bob@example.com')`
        )
        expect(await derivedIndexes(executeQuery, 'users')).toEqual([derived('users', ['email'])])
        const result = await executeQuery(
          `SELECT name FROM users WHERE email = 'alice@example.com'`
        )
        expect(result.rows).toEqual([{ name: 'Alice' }])
      })

      await test.step('APP-TABLES-014: The derived index is listed in pg_indexes under its table', async () => {
        const index = await executeQuery(
          `SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_subscribers_country'`
        )
        expect(index.rows).toEqual([
          { indexname: 'sovrium_subscribers_country', tablename: 'subscribers' },
        ])
      })

      await test.step('APP-TABLES-INDEXES-002: A view filtering the last name and sorting the first name gets one composite index', async () => {
        await executeQuery(
          `INSERT INTO contacts (first_name, last_name, phone) VALUES ('Alice', 'Smith', '555-1111'), ('Bob', 'Smith', '555-2222')`
        )
        expect(await derivedIndexes(executeQuery, 'contacts')).toEqual([
          derived('contacts', ['last_name', 'first_name']),
        ])
        const lookup = await executeQuery(
          `SELECT phone FROM contacts WHERE last_name = 'Smith' AND first_name = 'Alice'`
        )
        expect(lookup.rows).toEqual([{ phone: '555-1111' }])
      })

      await test.step('APP-TABLES-INDEXES-003: A field declared unique refuses a duplicate through its unique index', async () => {
        await executeQuery(
          `INSERT INTO accounts (username, email) VALUES ('alice123', 'alice@example.com')`
        )
        expect(await derivedIndexes(executeQuery, 'accounts')).toEqual([])
        await expect(
          executeQuery(
            `INSERT INTO accounts (username, email) VALUES ('alice123', 'duplicate@example.com')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint "accounts_username_key"/)
      })

      await test.step('APP-TABLES-INDEXES-004: A table nothing reads holds only the engine-made indexes', async () => {
        await expect
          .poll(() => usableIndexNames(executeQuery, 'logs'), { timeout: 30_000 })
          .toEqual([expect.stringMatching(/^cs_fts_/), 'idx_logs_deleted_at', 'logs_pkey'])
      })

      await test.step('APP-TABLES-INDEXES-005: Several views each get their own index', async () => {
        await executeQuery(
          `INSERT INTO products (sku, name, category, price) VALUES ('SKU-001', 'Headphones', 'Electronics', 99.99), ('SKU-002', 'Notebook', 'Stationery', 4.5)`
        )
        expect(await derivedIndexes(executeQuery, 'products')).toEqual([
          derived('products', ['category']),
          derived('products', ['price']),
          derived('products', ['sku']),
        ])
        const cheap = await executeQuery(`SELECT name FROM products WHERE price < 50`)
        expect(cheap.rows).toEqual([{ name: 'Notebook' }])
      })

      await test.step('APP-TABLES-INDEXES-006: A view sorting a timestamp indexes it for ORDER BY and ranges', async () => {
        await executeQuery(
          `INSERT INTO meetings (title, starts_at) VALUES ('Kick-off', '2024-01-01 10:00:00'), ('Review', '2024-01-02 10:00:00'), ('Retro', '2024-01-03 10:00:00')`
        )
        expect(await derivedIndexes(executeQuery, 'meetings')).toEqual([
          derived('meetings', ['starts_at']),
        ])
        const latest = await executeQuery(
          `SELECT title FROM meetings WHERE starts_at > '2024-01-01' ORDER BY starts_at DESC LIMIT 1`
        )
        expect(latest.rows).toEqual([{ title: 'Retro' }])
      })

      await test.step('APP-TABLES-INDEXES-007: A unique rule with a condition holds per tenant among active accounts', async () => {
        await executeQuery(
          `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', true), (2, 'alice', true)`
        )
        await expect(
          executeQuery(
            `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', true)`
          )
        ).rejects.toThrow(
          /duplicate key value violates unique constraint "uq_tenant_users_active_username"/
        )
        const inactive = await executeQuery(
          `INSERT INTO tenant_users (tenant_id, username, active) VALUES (1, 'alice', false) RETURNING username`
        )
        expect(inactive.rows).toEqual([{ username: 'alice' }])
      })

      await test.step('APP-TABLES-INDEXES-008: A field searched by its words gets a GIN word index', async () => {
        await executeQuery(
          `INSERT INTO articles (title, content) VALUES ('PostgreSQL Tutorial', 'Learn about database indexes')`
        )
        const index = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_articles_content_fulltext'`
        )
        expect(String(index.rows[0]?.indexdef)).toContain('USING gin')
        const search = await executeQuery(
          `SELECT title FROM articles WHERE to_tsvector('english', content) @@ to_tsquery('english', 'database')`
        )
        expect(search.rows).toEqual([{ title: 'PostgreSQL Tutorial' }])
      })

      await test.step('APP-TABLES-INDEXES-011: A view filtering then sorting gets one composite index', async () => {
        expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
          derived('orders', ['status', 'placed_at']),
        ])
      })

      await test.step('APP-TABLES-INDEXES-012: A page data source and a record page each get their index', async () => {
        expect(await derivedIndexes(executeQuery, 'shipments')).toEqual([
          derived('shipments', ['reference']),
          derived('shipments', ['region', 'placed_at']),
        ])
      })

      await test.step('APP-TABLES-INDEXES-013: A row rule field and the retention field are indexed', async () => {
        expect(await derivedIndexes(executeQuery, 'messages')).toEqual([
          derived('messages', ['received_at']),
          derived('messages', ['visibility']),
        ])
        expect(await derivedIndexes(executeQuery, 'events')).toEqual([
          derived('events', ['created_at']),
        ])
      })

      await test.step('APP-TABLES-INDEXES-014: Text matches, long texts and or groups give no index', async () => {
        expect(await derivedIndexes(executeQuery, 'guides')).toEqual([derived('guides', ['state'])])
      })

      await test.step('APP-TABLES-INDEXES-015: A read another index serves gets no second one', async () => {
        expect(await derivedIndexes(executeQuery, 'invoices')).toEqual([
          derived('invoices', ['status', 'placed_at']),
        ])
      })

      await test.step('APP-TABLES-INDEXES-016: A grouped view reads by its group, an unsorted range by its field', async () => {
        expect(await derivedIndexes(executeQuery, 'quotes')).toEqual([
          derived('quotes', ['status']),
          derived('quotes', ['total']),
        ])
      })

      await test.step('APP-TABLES-INDEXES-017: At most eight derived indexes, the most-read first', async () => {
        await expect
          .poll(async () => [...(await derivedIndexes(executeQuery, 'tickets'))].sort(), {
            timeout: 30_000,
          })
          .toEqual(
            ['priority', 'category', 'assignee', 'queue', 'channel', 'region', 'language', 'source']
              .map((field) => derived('tickets', [field]))
              .sort()
          )
      })

      // ── Boot 2: a refused config ──

      await test.step('APP-TABLES-INDEXES-009: A unique rule naming a missing field is refused', async () => {
        await expect(startServerWithSchema(usersUniqueOn(['tenant_id', 'email']))).rejects.toThrow(
          'Unique constraint unique[0] (fields: tenant_id, email) references non-existent field "tenant_id"'
        )
      })

      await test.step('APP-TABLES-INDEXES-010: Two unique rules of one table under one name are refused, naming it', async () => {
        await expect(
          startServerWithSchema(
            usersUniqueOn(['name', 'email'], 'uq_users_contact', ['name', 'phone'])
          )
        ).rejects.toThrow(/uq_users_contact/)
      })

      await test.step('APP-TABLES-INDEXES-021: A table declaring indexes is refused, naming views and unique', async () => {
        await expect(
          startServerWithSchema(withIndexes({ name: 'idx_orders_status', fields: ['status'] }))
        ).rejects.toThrow(/`indexes` has been removed[\s\S]*view/)
        await expect(
          startServerWithSchema(
            withIndexes({ name: 'uq_orders_reference', fields: ['reference'], unique: true })
          )
        ).rejects.toThrow(/`indexes` has been removed[\s\S]*`unique`[\s\S]*`name`/)
      })

      // ── Boots 3-9: a config that changes on one database, a first start beside a sovrium_ table ──

      await test.step('APP-TABLES-INDEXES-018: A hand-made index stays, an unneeded derived one goes', async () => {
        await resetPublicSchema()
        await startServerWithSchema(orderDeskReading('status'))
        await executeQuery('CREATE INDEX hand_orders_total ON orders (total)')
        await startServerWithSchema(orderDeskReading('region'))
        expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
          derived('orders', ['region']),
        ])
        const hand = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'hand_orders_total'`
        )
        expect(hand.rows).toEqual([
          { indexdef: 'CREATE INDEX hand_orders_total ON public.orders USING btree (total)' },
        ])
      })

      await test.step('APP-TABLES-INDEXES-019: An existing index over the wanted fields is adopted, not rebuilt', async () => {
        await resetPublicSchema()
        await startServerWithSchema(upgradedOrderDesk(false))
        await executeQuery('CREATE INDEX idx_orders_status ON orders (status)')
        const before = await executeQuery(
          `SELECT oid::text AS oid FROM pg_class WHERE relname = 'idx_orders_status'`
        )
        await startServerWithSchema(upgradedOrderDesk(true))
        expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
          derived('orders', ['region']),
        ])
        const after = await executeQuery(
          `SELECT oid::text AS oid FROM pg_class WHERE relname = 'idx_orders_status'`
        )
        expect(after.rows).toEqual(before.rows)
      })

      await test.step('APP-TABLES-INDEXES-023: A table named like the derived index declared beside it steps the index around it, on PostgreSQL', async () => {
        await resetPublicSchema()
        await startServerWithSchema(orderDeskWithStatusLog(true))
        const logged = await executeQuery(
          `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid') RETURNING changed_to`
        )
        expect(logged.rows).toEqual([{ changed_to: 'paid' }])
        await expect
          .poll(async () =>
            (
              await executeQuery(
                `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'`
              )
            ).rows.map((row) => ({
              name: String(row.indexname),
              columns: String(row.indexdef).replace(/^.* USING btree /, ''),
            }))
          )
          .toEqual([{ name: expect.stringMatching(steppedStatusIndex), columns: '(status)' }])
      })

      await test.step('APP-TABLES-INDEXES-025: A table added under the name of an index derived earlier starts, on PostgreSQL', async () => {
        await resetPublicSchema()
        await startServerWithSchema(orderDeskWithStatusLog(false))
        await expect
          .poll(async () => derivedIndexes(executeQuery, 'orders'))
          .toEqual([derived('orders', ['status'])])
        await startServerWithSchema(orderDeskWithStatusLog(true))
        const logged = await executeQuery(
          `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid') RETURNING changed_to`
        )
        expect(logged.rows).toEqual([{ changed_to: 'paid' }])
        await expect
          .poll(async () =>
            (
              await executeQuery(
                `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'`
              )
            ).rows.map((row) => ({
              name: String(row.indexname),
              columns: String(row.indexdef).replace(/^.* USING btree /, ''),
            }))
          )
          .toEqual([{ name: expect.stringMatching(steppedStatusIndex), columns: '(status)' }])
      })

      // ── Boots 10-11: a PostgreSQL restart answers before its index is built ──

      await test.step('APP-TABLES-INDEXES-022: A PostgreSQL restart answers first, and builds an index waiting on an open transaction once it ends', async () => {
        await resetPublicSchema()
        const orders = {
          id: 1,
          name: 'orders',
          fields: orderFields,
          permissions: { read: 'all' as const },
        }
        const first = await startServerWithSchema(
          { name: 'order-desk', tables: [orders] },
          { mode: 'spawn' }
        )
        await executeQuery(
          `INSERT INTO orders (reference, status, region, placed_at) VALUES ('ORD-1001', 'open', 'north', '2026-11-02T09:30:00Z')`
        )
        const analyst = new Pool({ connectionString: first.databaseUrl, max: 1 })
        const report = await analyst.connect()
        try {
          await report.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
          await report.query('SELECT count(*) FROM orders')
          await startServerWithSchema(
            {
              name: 'order-desk',
              tables: [orders],
              pages: [
                {
                  id: '1',
                  name: 'north',
                  path: '/north',
                  meta: {
                    lang: 'en-GB',
                    title: 'Northern orders',
                    description: 'Orders of the north',
                  },
                  components: [
                    {
                      type: 'list',
                      props: { id: 'north-orders' },
                      dataSource: {
                        table: 'orders',
                        filter: [{ field: 'region', operator: 'eq', value: 'north' }],
                        sort: [{ field: 'placed_at', direction: 'desc' }],
                      },
                      children: [{ type: 'text', content: '$record.reference' }],
                    },
                  ],
                },
              ],
            },
            { mode: 'spawn' }
          )
          expect((await request.get('/api/health')).status()).toBe(200)
          const read = await request.get('/api/tables/orders/records')
          expect(read.status()).toBe(200)
          expect(await read.text()).toContain('ORD-1001')
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    `SELECT count(*)::int AS waiting FROM pg_stat_activity
                       WHERE query ILIKE 'CREATE INDEX CONCURRENTLY%sovrium_orders_region_placed_at%'
                         AND wait_event_type = 'Lock'`
                  )
                ).rows[0]?.waiting,
              { timeout: 15_000 }
            )
            .toBe(1)
          const building = await executeQuery(
            `SELECT count(*)::int AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
               WHERE c.relname = 'sovrium_orders_region_placed_at' AND i.indisvalid`
          )
          expect(building.rows[0]?.valid).toBe(0)
          await report.query('COMMIT')
        } finally {
          report.release()
          await analyst.end()
        }
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                     WHERE c.relname = 'sovrium_orders_region_placed_at'`
                )
              ).rows,
            { timeout: 30_000 }
          )
          .toEqual([{ valid: true }])
        expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
          derived('orders', ['region', 'placed_at']),
        ])
      })

      // ── Boots 12-13 and a peer: a second server leaves a build to the first ──

      await test.step('APP-TABLES-INDEXES-027: A second server leaves a derived index the first is building to it, builds its other tables meanwhile, and the index the first server built is the one that ends usable, on PostgreSQL', async () => {
        await resetPublicSchema()
        const orderDesk = {
          name: 'order-desk',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: orderFields,
              permissions: { read: 'all' as const },
              views: [oneFieldView('region')],
            },
            {
              id: 2,
              name: 'customers',
              fields: [
                { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'city', type: 'single-line-text' as const },
              ],
              permissions: { read: 'all' as const },
              views: [oneFieldView('city')],
            },
          ],
        }
        const first = await startServerWithSchema(orderDesk, { mode: 'spawn' })
        await executeQuery(
          `INSERT INTO orders (reference, status, region, placed_at) VALUES ('ORD-2001', 'open', 'north', '2026-11-03T10:15:00Z')`
        )
        await executeQuery(`INSERT INTO customers (full_name, city) VALUES ('Ines Duarte', 'Lyon')`)
        await expect
          .poll(
            async () => [
              ...(await indexState(executeQuery, 'sovrium_orders_region')).map((i) => i.valid),
              ...(await indexState(executeQuery, 'sovrium_customers_city')).map((i) => i.valid),
            ],
            { timeout: 30_000 }
          )
          .toEqual([true, true])
        await executeQuery(`DROP INDEX sovrium_orders_region`)
        await executeQuery(`DROP INDEX sovrium_customers_city`)
        const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
        const edit = await agent.connect()
        let buildingOid: number | undefined
        try {
          await edit.query('BEGIN')
          await edit.query(`UPDATE orders SET region = region WHERE reference = 'ORD-2001'`)
          await startServerWithSchema(orderDesk, { mode: 'spawn' })
          await expect
            .poll(
              async () =>
                (await indexState(executeQuery, 'sovrium_orders_region')).map((i) => i.valid),
              { timeout: 15_000 }
            )
            .toEqual([false])
          buildingOid = (await indexState(executeQuery, 'sovrium_orders_region'))[0]?.oid
          const second = await startPeerServer()
          expect((await second.request.get('/api/health')).status()).toBe(200)
          const read = await second.request.get('/api/tables/customers/records')
          expect(read.status()).toBe(200)
          expect(await read.text()).toContain('Ines Duarte')
          await expect
            .poll(
              async () =>
                (await indexState(executeQuery, 'sovrium_customers_city')).map((i) => i.valid),
              { timeout: 30_000 }
            )
            .toEqual([true])
          expect(await indexState(executeQuery, 'sovrium_orders_region')).toEqual([
            { oid: buildingOid, valid: false },
          ])
          await edit.query('ROLLBACK')
        } finally {
          edit.release()
          await agent.end()
        }
        await expect
          .poll(
            async () => ({
              orders: await indexState(executeQuery, 'sovrium_orders_region'),
              running: await derivedIndexStatementsRunning(executeQuery),
            }),
            { timeout: 30_000 }
          )
          .toEqual({ orders: [{ oid: buildingOid, valid: true }], running: 0 })
        expect(await derivedIndexes(executeQuery, 'orders')).toEqual([
          derived('orders', ['region']),
        ])
        expect(await derivedIndexes(executeQuery, 'customers')).toEqual([
          derived('customers', ['city']),
        ])
        const orderRead = await request.get('/api/tables/orders/records')
        expect(orderRead.status()).toBe(200)
        expect(await orderRead.text()).toContain('ORD-2001')
      })

      // ── Boots 14-17: SQLite ──

      await test.step('APP-TABLES-INDEXES-020: The same composite index is derived on SQLite', async () => {
        await startServerWithSchema(
          {
            name: 'order-desk',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: orderFields,
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'open_orders',
                    name: 'Open orders',
                    filters: { field: 'status', operator: 'equals', value: 'open' },
                    sorts: [{ field: 'placed_at', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite', mode: 'spawn' }
        )
        const indexes = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\' ORDER BY name`
        )
        const columns = await executeQuery(
          `SELECT name FROM pragma_index_info('sovrium_orders_status_placed_at') ORDER BY seqno`
        )
        expect(indexes.rows).toEqual([{ name: 'sovrium_orders_status_placed_at' }])
        expect(columns.rows).toEqual([{ name: 'status' }, { name: 'placed_at' }])
      })

      await test.step('APP-TABLES-INDEXES-026: A table added under the name of an index derived earlier starts, on SQLite', async () => {
        await startServerWithSchema(orderDeskWithStatusLog(false), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
        })
        const first = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
        )
        expect(first.rows).toEqual([{ name: 'sovrium_orders_status' }])
        await startServerWithSchema(orderDeskWithStatusLog(true), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
        })
        await executeQuery(
          `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid')`
        )
        const logged = await executeQuery(`SELECT changed_to FROM sovrium_orders_status`)
        expect(logged.rows).toEqual([{ changed_to: 'paid' }])
        const indexes = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
        )
        expect(indexes.rows).toEqual([{ name: expect.stringMatching(steppedStatusIndex) }])
        const columns = await executeQuery(
          `SELECT name FROM pragma_index_info('${String(indexes.rows[0]?.name)}') ORDER BY seqno`
        )
        expect(columns.rows).toEqual([{ name: 'status' }])
      })

      await test.step('APP-TABLES-INDEXES-024: A table named like the derived index declared beside it steps the index around it, on SQLite', async () => {
        await startServerWithSchema(orderDeskWithStatusLog(true), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
          freshDatabase: true,
        })
        await executeQuery(
          `INSERT INTO sovrium_orders_status (reference, changed_to) VALUES ('ORD-1001', 'paid')`
        )
        const logged = await executeQuery(`SELECT changed_to FROM sovrium_orders_status`)
        expect(logged.rows).toEqual([{ changed_to: 'paid' }])
        const indexes = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' AND name LIKE 'sovrium\\_%' ESCAPE '\\'`
        )
        expect(indexes.rows).toEqual([{ name: expect.stringMatching(steppedStatusIndex) }])
        const columns = await executeQuery(
          `SELECT name FROM pragma_index_info('${String(indexes.rows[0]?.name)}') ORDER BY seqno`
        )
        expect(columns.rows).toEqual([{ name: 'status' }])
      })
    }
  )
})
