/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Table Identity Across Config Edits
 *
 * Source: src/infrastructure/database/schema-migration/rename-detection.ts
 *
 * HOW TABLES ARE PAIRED
 * ------------------------------------------------------------------------------
 * `detectTableRenames` pairs the stored schema snapshot against the current
 * config BY TABLE `id`: same id + different name is read as a rename and emitted
 * as `ALTER TABLE <old> RENAME TO <new>`.
 *
 * Table `id` is optional. When it is omitted, `autoGenerateTableIds`
 * (`src/domain/models/app/tables/table-transforms-service.ts`) assigns `maxId + 1, +2, …` in
 * ARRAY ORDER, so for a config that declares no ids the id IS the array index. Inserting a
 * table anywhere but the END of `tables:` therefore shifts every id after it, and that shift
 * is not a cascade of renames: every declared table keeps its own rows.
 *
 * The destructive guard is not enough to hold this: it only fires when the two tables'
 * columns differ, and two tables of the same shape would exchange rows in silence.
 *
 * WHAT EACH EDIT IS READ AS (both dialects)
 *
 * | Config edit                                          | Result                       |
 * | ---------------------------------------------------- | ---------------------------- |
 * | no ids declared, table inserted MID-array | an addition |
 * | no ids declared, table APPENDED at end | an addition (no id shifts) |
 * | explicit stable ids, new table given a FRESH id | an addition |
 * | explicit ids renumbered so a new table reuses an id | an addition |
 * | rename with the same id, old name gone | a genuine rename |
 *
 * THE INVARIANT THESE SPECS LOCK
 * ------------------------------------------------------------------------------
 * A table whose name is still present in the CURRENT config has not been renamed — whatever
 * its id says. In a genuine rename the old name is gone from the config. Where that test
 * cannot decide — two tables exchanging names in one edit — Sovrium must REFUSE with a
 * diagnostic naming both tables rather than guess (TABLE-IDENTITY-008).
 *
 * These specs assert OUTCOMES — the app boots, rows stay in the table that owns them,
 * foreign keys stay enforced — never emitted DDL or the matching strategy, which is an
 * implementation matter.
 *
 * Every scenario is a multi-table app with relationships and rows; the rest of the
 * schema-evolution suite exercises STANDALONE tables.
 */

// ---------------------------------------------------------------------------
// Shared table definitions. None declare an `id` — the shape a template or a
// hand-written config actually has (`src/templates/*/config/tables/*.yaml` declare
// ids; a hand-written config usually declares none).
// ---------------------------------------------------------------------------

const authorsTable = {
  name: 'authors',
  fields: [
    { name: 'name', type: 'single-line-text' as const, required: true },
    { name: 'email', type: 'email' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

const postsTable = {
  name: 'posts',
  fields: [
    { name: 'title', type: 'single-line-text' as const, required: true },
    { name: 'slug', type: 'single-line-text' as const },
    { name: 'body', type: 'long-text' as const },
    { name: 'published_at', type: 'date' as const },
    {
      name: 'author',
      type: 'relationship' as const,
      relatedTable: 'authors',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

const commentsTable = {
  name: 'comments',
  fields: [
    { name: 'body', type: 'long-text' as const, required: true },
    {
      name: 'post',
      type: 'relationship' as const,
      relatedTable: 'posts',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/** The newly-added table. Its column set does NOT overlap `posts`. */
const metricsTable = {
  name: 'metrics',
  fields: [
    { name: 'metric_name', type: 'single-line-text' as const, required: true },
    { name: 'views', type: 'number' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/**
 * The same-shape pair. `archive` declares EXACTLY the columns `notes` declares,
 * so when an id shift makes the differ read `notes` as renamed to `archive`
 * there is nothing to drop and nothing to add, so the destructive guard would
 * not fire.
 */
const standalonePostsTable = {
  name: 'posts',
  fields: [
    { name: 'title', type: 'single-line-text' as const, required: true },
    { name: 'body', type: 'long-text' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

const notesTable = {
  name: 'notes',
  fields: [
    { name: 'body', type: 'long-text' as const, required: true },
    {
      name: 'post',
      type: 'relationship' as const,
      relatedTable: 'posts',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

const archiveTable = {
  ...notesTable,
  name: 'archive',
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/** Row counts come back as strings on Postgres and numbers on SQLite. */
const rowCount = async (executeQuery: ExecuteQueryFn, table: string): Promise<number> =>
  Number((await executeQuery(`SELECT COUNT(*) as count FROM ${table}`)).count)

/** Seed one row into each of `authors` / `posts` / `comments`. */
const seedContent = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([
    `INSERT INTO authors (name, email) VALUES ('Alice Martin', 'alice@example.com')`,
    `INSERT INTO posts (title, slug, body, author) VALUES ('Launch notes', 'launch-notes', 'We shipped.', 1)`,
    `INSERT INTO comments (body, post) VALUES ('Congratulations', 1)`,
  ])
}

/**
 * Two tables joined by a many-to-many link: `orders` (id 1) declares `clients`,
 * linking to `clients` (id 2). The engine keeps the links in a junction table
 * named from both DATABASE names, source first — `orders_clients`, with
 * `order_id` and `client_id`. Both ids are explicit, so a name change under the
 * same id is a rename (DEC-227).
 */
const linkedTables = (ordersName: string, clientsName: string) => [
  {
    id: 2,
    name: clientsName,
    permissions: { read: 'all' as const },
    fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
  },
  {
    id: 1,
    name: ordersName,
    permissions: { read: 'all' as const },
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
      {
        id: 2,
        name: 'clients',
        type: 'relationship' as const,
        relatedTable: clientsName,
        relationType: 'many-to-many' as const,
      },
    ],
  },
]

type IdentityFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** Whether a physical table exists, on either engine. */
const relationExists = async (
  executeQuery: ExecuteQueryFn,
  dialect: 'postgres' | 'sqlite',
  table: string
): Promise<boolean> => {
  const probe =
    dialect === 'postgres'
      ? `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '${table}'`
      : `SELECT COUNT(*) as count FROM sqlite_master WHERE type = 'table' AND name = '${table}'`
  return Number((await executeQuery(probe)).count) > 0
}

/** The ids of the clients linked to order 1 of the table at id 1, as the records API reads them. */
const linkedClientIds = async (
  request: IdentityFixtures['request']
): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/1/records/1')
  const text = await response.text()
  expect(response.status(), `reading the order answered ${response.status()}: ${text}`).toBe(200)
  const clients = (JSON.parse(text) as { fields: { clients?: unknown } }).fields.clients
  return (Array.isArray(clients) ? clients : [])
    .map((client: unknown) =>
      String(typeof client === 'object' && client !== null && 'id' in client ? client.id : client)
    )
    .sort()
}

/**
 * Boot `orders` and `clients` with order ORD-1042 linked to Acme and Globex, then
 * rename one of the two tables under its id and check that the links came along.
 *
 * The link table is renamed with them: under its old name it would read as an
 * obsolete table holding rows.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` tests and the regression.
 */
const expectLinksToFollowATableRename = async (
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Pick<IdentityFixtures, 'startServerWithSchema' | 'executeQuery' | 'request'>,
  dialect: 'postgres' | 'sqlite',
  rename: { readonly orders: string; readonly clients: string; readonly junction: string }
): Promise<void> => {
  const options = { databaseEngine: dialect }

  // GIVEN: order ORD-1042 linked to two clients
  await startServerWithSchema(
    { name: 'ops-app', tables: linkedTables('orders', 'clients') },
    options
  )
  await executeQuery(`INSERT INTO clients (company) VALUES ('Acme'), ('Globex')`)
  await executeQuery(`INSERT INTO orders (reference) VALUES ('ORD-1042')`)
  await executeQuery(`INSERT INTO orders_clients (order_id, client_id) VALUES (1, 1), (1, 2)`)
  expect(await linkedClientIds(request), `links before the rename (${dialect})`).toEqual(['1', '2'])

  // WHEN: one of the two tables is renamed under its explicit id
  const failure = await startServerWithSchema(
    { name: 'ops-app', tables: linkedTables(rename.orders, rename.clients) },
    options
  ).then(
    () => undefined,
    (error: unknown) => String(error)
  )

  // THEN: the rename boots
  expect(failure, `the rename was refused (${dialect})`).toBeUndefined()

  // THEN: the order still reads both of its clients through the records API
  expect(await linkedClientIds(request), `links after the rename (${dialect})`).toEqual(['1', '2'])

  // THEN: the links moved to the table derived from the new names — none are
  // left behind under the old one
  expect(await rowCount(executeQuery, rename.junction), `rows in ${rename.junction}`).toBe(2)
  expect(await relationExists(executeQuery, dialect, 'orders_clients')).toBe(false)

  // THEN: the moved link table still holds a foreign key on each of the two
  // tables, under their new names
  const keys = await executeQuery(
    dialect === 'postgres'
      ? `SELECT confrelid::regclass::text AS target FROM pg_constraint WHERE conrelid = '${rename.junction}'::regclass AND contype = 'f'`
      : `SELECT "table" AS target FROM pragma_foreign_key_list('${rename.junction}')`
  )
  expect(
    (keys.rows as ReadonlyArray<{ target: string }>).map((row) => row.target).toSorted(),
    `foreign keys of ${rename.junction} (${dialect})`
  ).toEqual([rename.clients, rename.orders].toSorted())
}

/**
 * A mentoring programme whose people have mentors among the people — a table
 * linked to itself many-to-many — booted under the table name given.
 */
const mentoringTables = (tableName: string) => [
  {
    id: 1,
    name: tableName,
    permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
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
]

/** The ids of the mentors of person 3 of the table at id 1, as the records API reads them. */
const mentorIds = async (request: IdentityFixtures['request']): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/1/records/3')
  const text = await response.text()
  expect(response.status(), `reading the person answered ${response.status()}: ${text}`).toBe(200)
  const mentors = (JSON.parse(text) as { fields: { mentors?: unknown } }).fields.mentors
  return (Array.isArray(mentors) ? mentors : []).map(String).toSorted()
}

/**
 * Boot the programme as `people`, give Katherine two mentors, rename the table
 * `staff` under its id, and check the links came along.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and the regression.
 */
const expectSelfLinksToFollowATableRename = async (
  { startServerWithSchema, request }: Pick<IdentityFixtures, 'startServerWithSchema' | 'request'>,
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  const options = { databaseEngine: dialect }

  // GIVEN: Katherine has Ada and Grace as mentors
  await startServerWithSchema({ name: 'mentoring', tables: mentoringTables('people') }, options)
  for (const full_name of ['Ada Lovelace', 'Grace Hopper']) {
    await request.post('/api/tables/1/records', { data: { full_name } })
  }
  await request.post('/api/tables/1/records', {
    data: { full_name: 'Katherine Johnson', mentors: [1, 2] },
  })
  expect(await mentorIds(request), `mentors before the rename (${dialect})`).toEqual(['1', '2'])

  // WHEN: the table is renamed `staff` under its explicit id
  const failure = await startServerWithSchema(
    { name: 'mentoring', tables: mentoringTables('staff') },
    options
  ).then(
    () => undefined,
    (error: unknown) => String(error)
  )

  // THEN: the rename boots and Katherine still reads both mentors
  expect(failure, `the rename was refused (${dialect})`).toBeUndefined()
  expect(await mentorIds(request), `mentors after the rename (${dialect})`).toEqual(['1', '2'])

  // AND: the renamed table still takes writes: no trigger names the old table
  const renamed = await request.patch('/api/tables/1/records/3', {
    data: { full_name: 'Katherine G. Johnson' },
  })
  expect(renamed.status(), `a write after the rename (${dialect})`).toBe(200)
  expect(await mentorIds(request), `mentors after the write (${dialect})`).toEqual(['1', '2'])
}

/** The PostgreSQL object id of a table: it survives a rename, and a rebuild replaces it. */
const tableOid = async (executeQuery: ExecuteQueryFn, table: string): Promise<string> =>
  String((await executeQuery(`SELECT '${table}'::regclass::oid::text AS oid`)).oid)

/**
 * Rename a populated `orders` to `report_requests` under its id on PostgreSQL,
 * and check the table was renamed in place rather than rebuilt and copied.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 */
const expectPlainRenameInPlace = async ({
  startServerWithSchema,
  executeQuery,
}: Pick<IdentityFixtures, 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  const options = { databaseEngine: 'postgres' as const }
  const ordersTable = (name: string) => ({
    id: 1,
    name,
    fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    permissions: {
      read: 'all',
      comment: 'all',
      create: 'all',
      update: 'all',
      delete: 'all',
    } as const,
  })

  // GIVEN: `orders` holds two orders
  await startServerWithSchema({ name: 'ops-app', tables: [ordersTable('orders')] }, options)
  await executeQuery(`INSERT INTO orders (reference) VALUES ('ORD-1042'), ('ORD-1043')`)
  const before = await tableOid(executeQuery, 'orders')

  // WHEN: it is renamed `report_requests` under the same id
  await startServerWithSchema(
    { name: 'ops-app', tables: [ordersTable('report_requests')] },
    options
  )

  // THEN: it is the same table under a new name — same object id — holding the same orders
  expect(await tableOid(executeQuery, 'report_requests')).toBe(before)
  const orders = await executeQuery(`SELECT reference FROM report_requests ORDER BY id`)
  expect(orders.rows.map((row) => row['reference'])).toEqual(['ORD-1042', 'ORD-1043'])

  // AND: nothing on it is still named after `orders`: no trigger, unique
  // constraint or index is kept beside the one of the new name
  const leftovers = await executeQuery(
    `SELECT tgname AS name FROM pg_trigger WHERE tgrelid = 'report_requests'::regclass AND NOT tgisinternal AND tgname LIKE '%orders%'
     UNION ALL SELECT conname FROM pg_constraint WHERE conrelid = 'report_requests'::regclass AND conname LIKE 'orders%'
     UNION ALL SELECT indexname FROM pg_indexes WHERE tablename = 'report_requests' AND indexname LIKE '%orders%'`
  )
  expect(leftovers.rows.map((row) => row['name'])).toEqual([])
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-IDENTITY: Table Identity Across Config Edits', () => {
  test(
    'MIGRATION-TABLE-IDENTITY-001: should boot after a table is inserted mid-array in an id-less config (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated three-table content app whose config declares no table ids
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        { name: 'content-app', tables: [authorsTable, postsTable, commentsTable] },
        options
      )
      await seedContent(executeQuery)

      // WHEN: the author inserts `metrics` between `authors` and `posts` and reboots
      await startServerWithSchema(
        { name: 'content-app', tables: [authorsTable, metricsTable, postsTable, commentsTable] },
        options
      )

      // THEN: the app boots and every table still owns its own rows
      expect(await rowCount(executeQuery, 'posts')).toBe(1)
      expect(await rowCount(executeQuery, 'comments')).toBe(1)
      expect(await rowCount(executeQuery, 'authors')).toBe(1)

      // THEN: `posts` still holds its own columns and data — it was not renamed
      const post = await executeQuery(`SELECT title, slug FROM posts LIMIT 1`)
      expect(post.title).toBe('Launch notes')
      expect(post.slug).toBe('launch-notes')

      // THEN: the newly declared table exists, is empty, and has its own columns
      expect(await rowCount(executeQuery, 'metrics')).toBe(0)
      const metricColumns = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='metrics' AND column_name IN ('metric_name','views')`
      )
      expect(Number(metricColumns.count)).toBe(2)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-002: should boot after a table is inserted mid-array in an id-less config (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same populated content app on the zero-config default engine
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        { name: 'content-app', tables: [authorsTable, postsTable, commentsTable] },
        options
      )
      await seedContent(executeQuery)

      // WHEN: the author inserts `metrics` between `authors` and `posts` and reboots
      await startServerWithSchema(
        { name: 'content-app', tables: [authorsTable, metricsTable, postsTable, commentsTable] },
        options
      )

      // THEN: the app boots and every table still owns its own rows
      expect(await rowCount(executeQuery, 'posts')).toBe(1)
      expect(await rowCount(executeQuery, 'comments')).toBe(1)
      expect(await rowCount(executeQuery, 'authors')).toBe(1)
      expect(await rowCount(executeQuery, 'metrics')).toBe(0)

      // THEN: `posts` still holds its own data — it was not renamed into `metrics`
      const post = await executeQuery(`SELECT title, slug FROM posts LIMIT 1`)
      expect(post.title).toBe('Launch notes')
      expect(post.slug).toBe('launch-notes')
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-003: should keep rows in their own table when the inserted table has a compatible column set (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated two-table app where `notes` references `posts`
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        { name: 'blog-app', tables: [standalonePostsTable, notesTable] },
        options
      )
      await executeQuery([
        `INSERT INTO posts (title, body) VALUES ('Launch notes', 'We shipped.')`,
        `INSERT INTO notes (body, post) VALUES ('Internal memo', 1)`,
      ])

      // WHEN: the author inserts `archive` between `posts` and `notes` and reboots
      await startServerWithSchema(
        { name: 'blog-app', tables: [standalonePostsTable, archiveTable, notesTable] },
        options
      )

      // THEN: the note is still a note — it was not silently moved into `archive`
      expect(await rowCount(executeQuery, 'notes')).toBe(1)
      const note = await executeQuery(`SELECT body FROM notes LIMIT 1`)
      expect(note.body).toBe('Internal memo')

      // THEN: the newly declared table starts empty — it inherited nobody's rows
      expect(await rowCount(executeQuery, 'archive')).toBe(0)

      // THEN: the untouched table around the insertion point is unaffected
      const post = await executeQuery(`SELECT title FROM posts LIMIT 1`)
      expect(post.title).toBe('Launch notes')
      expect(await rowCount(executeQuery, 'posts')).toBe(1)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-004: should keep rows in their own table when the inserted table has a compatible column set (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same pair on the zero-config default engine
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        { name: 'blog-app', tables: [standalonePostsTable, notesTable] },
        options
      )
      await executeQuery([
        `INSERT INTO posts (title, body) VALUES ('Launch notes', 'We shipped.')`,
        `INSERT INTO notes (body, post) VALUES ('Internal memo', 1)`,
      ])

      // WHEN: the author inserts `archive` between `posts` and `notes` and reboots
      await startServerWithSchema(
        { name: 'blog-app', tables: [standalonePostsTable, archiveTable, notesTable] },
        options
      )

      // THEN: the note is still a note — it was not silently moved into `archive`
      expect(await rowCount(executeQuery, 'notes')).toBe(1)
      const note = await executeQuery(`SELECT body FROM notes LIMIT 1`)
      expect(note.body).toBe('Internal memo')

      // THEN: the newly declared table starts empty — it inherited nobody's rows
      expect(await rowCount(executeQuery, 'archive')).toBe(0)

      // THEN: the untouched table around the insertion point is unaffected
      const post = await executeQuery(`SELECT title FROM posts LIMIT 1`)
      expect(post.title).toBe('Launch notes')
      expect(await rowCount(executeQuery, 'posts')).toBe(1)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-005: should preserve a foreign-key parent that an id shift would rename away (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated app where the table an id shift lands on is the PARENT
      // of a live foreign key. `tags` sits first so inserting at index 1 targets
      // `authors`, which `posts` references.
      const options = { databaseEngine: 'sqlite' as const }
      const tagsTable = {
        name: 'tags',
        fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: 'all',
          comment: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
        } as const,
      }
      const auditTable = {
        name: 'audit',
        fields: [{ name: 'note', type: 'long-text' as const }],
        permissions: {
          read: 'all',
          comment: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
        } as const,
      }

      await startServerWithSchema(
        { name: 'content-app', tables: [tagsTable, authorsTable, postsTable] },
        options
      )
      await executeQuery([
        `INSERT INTO tags (label) VALUES ('release')`,
        `INSERT INTO authors (name, email) VALUES ('Alice Martin', 'alice@example.com')`,
        `INSERT INTO posts (title, slug, body, author) VALUES ('Launch notes', 'launch-notes', 'We shipped.', 1)`,
      ])

      // WHEN: the author inserts `audit` between `tags` and `authors` and reboots
      await startServerWithSchema(
        { name: 'content-app', tables: [tagsTable, auditTable, authorsTable, postsTable] },
        options
      )

      // THEN: the app boots and the foreign-key parent kept its name and rows
      expect(await rowCount(executeQuery, 'authors')).toBe(1)
      const author = await executeQuery(`SELECT name FROM authors LIMIT 1`)
      expect(author.name).toBe('Alice Martin')

      // THEN: the child row still resolves to its parent
      const joined = await executeQuery(
        `SELECT posts.title as title, authors.name as author_name FROM posts JOIN authors ON posts.author = authors.id LIMIT 1`
      )
      expect(joined.title).toBe('Launch notes')
      expect(joined.author_name).toBe('Alice Martin')

      // THEN: the foreign key is still enforced against a non-existent parent
      await expect(async () => {
        await executeQuery(
          `INSERT INTO posts (title, slug, body, author) VALUES ('Orphan', 'orphan', 'No parent.', 9999)`
        )
      }).rejects.toThrow(/FOREIGN KEY constraint failed|violates foreign key/i)

      // THEN: the newly declared table exists and is empty
      expect(await rowCount(executeQuery, 'audit')).toBe(0)
      expect(await rowCount(executeQuery, 'tags')).toBe(1)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-006: should keep table identity when explicit ids are renumbered around a new table (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated app whose config DOES declare explicit sequential ids
      // (the `src/templates/*/config/tables/*.yaml` shape)
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'content-app',
          tables: [
            {
              ...authorsTable,
              id: 1,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...postsTable,
              id: 2,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...commentsTable,
              id: 3,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      )
      await seedContent(executeQuery)

      // WHEN: the author inserts `metrics` and renumbers the rest to stay
      // sequential — so `metrics` takes id 2, the id `posts` used to hold, while
      // `posts` itself is still declared under a new id
      await startServerWithSchema(
        {
          name: 'content-app',
          tables: [
            {
              ...authorsTable,
              id: 1,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...metricsTable,
              id: 2,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...postsTable,
              id: 3,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...commentsTable,
              id: 4,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      )

      // THEN: a table still declared under its own name was not renamed away
      expect(await rowCount(executeQuery, 'posts')).toBe(1)
      expect(await rowCount(executeQuery, 'comments')).toBe(1)
      const post = await executeQuery(`SELECT title FROM posts LIMIT 1`)
      expect(post.title).toBe('Launch notes')

      // THEN: the newly declared table exists and is empty
      expect(await rowCount(executeQuery, 'metrics')).toBe(0)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-007: should still rename a table when its id is stable and its old name is gone (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated app with explicit ids where `posts` is the PARENT of
      // `comments` — the genuine-rename case that must keep working. Wider than
      // MIGRATION-RENAME-TABLE-001, which renames a lone standalone table.
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'content-app',
          tables: [
            {
              ...authorsTable,
              id: 1,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...postsTable,
              id: 2,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...commentsTable,
              id: 3,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      )
      await seedContent(executeQuery)

      // WHEN: `posts` is renamed to `articles` under the SAME id, and the child's
      // relationship is repointed at the new name
      await startServerWithSchema(
        {
          name: 'content-app',
          tables: [
            {
              ...authorsTable,
              id: 1,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...postsTable,
              id: 2,
              name: 'articles',
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...commentsTable,
              id: 3,
              fields: [
                { name: 'body', type: 'long-text' as const, required: true },
                {
                  name: 'post',
                  type: 'relationship' as const,
                  relatedTable: 'articles',
                  relationType: 'many-to-one' as const,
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
        },
        options
      )

      // THEN: the rename happened and carried the data with it
      const article = await executeQuery(`SELECT title, slug FROM articles LIMIT 1`)
      expect(article.title).toBe('Launch notes')
      expect(article.slug).toBe('launch-notes')
      expect(await rowCount(executeQuery, 'articles')).toBe(1)

      // THEN: the old table name is gone
      const oldTable = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'posts'`
      )
      expect(Number(oldTable.count)).toBe(0)

      // THEN: the child kept its row and still resolves to the renamed parent
      const joined = await executeQuery(
        `SELECT comments.body as body, articles.title as parent FROM comments JOIN articles ON comments.post = articles.id LIMIT 1`
      )
      expect(joined.body).toBe('Congratulations')
      expect(joined.parent).toBe('Launch notes')
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-008: should refuse an ambiguous name swap with a diagnostic naming both tables (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two populated tables with stable explicit ids
      const options = { databaseEngine: 'postgres' as const }
      const products = {
        id: 1,
        name: 'products',
        fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: 'all',
          comment: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
        } as const,
      }
      const services = {
        id: 2,
        name: 'services',
        fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: 'all',
          comment: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
        } as const,
      }
      await startServerWithSchema({ name: 'catalog-app', tables: [products, services] }, options)
      await executeQuery([
        `INSERT INTO products (label) VALUES ('Widget')`,
        `INSERT INTO services (label) VALUES ('Consulting')`,
      ])

      // WHEN: the two tables EXCHANGE names in a single edit — id 1 now claims
      // `services` and id 2 claims `products`. No name-based test can tell this
      // from an id renumbering, so Sovrium must not guess.
      const failure = await startServerWithSchema(
        {
          name: 'catalog-app',
          tables: [
            {
              ...products,
              name: 'services',
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              ...services,
              name: 'products',
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      ).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused rather than silently guessing a rename order
      expect(failure).toBeDefined()

      // THEN: the refusal names BOTH tables caught in the ambiguity, so the
      // author can see which pair to disambiguate
      expect(failure).toMatch(/\bproducts\b/)
      expect(failure).toMatch(/\bservices\b/)

      // THEN: it is a Sovrium diagnostic, not a raw driver error leaking the
      // half-applied rename — `relation "services" already exists` names one
      // table, blames the database, and tells the author nothing actionable
      expect(failure).not.toMatch(/relation "\w+" already exists/)

      // THEN: both tables and their rows survive the refusal untouched
      expect(await rowCount(executeQuery, 'products')).toBe(1)
      expect(await rowCount(executeQuery, 'services')).toBe(1)
      const widget = await executeQuery(`SELECT label FROM products LIMIT 1`)
      expect(widget.label).toBe('Widget')
      const consulting = await executeQuery(`SELECT label FROM services LIMIT 1`)
      expect(consulting.label).toBe('Consulting')
    }
  )

  // ============================================================================
  // A TABLE REPLACED BY ANOTHER IN AN ID-LESS CONFIG
  //
  // The author deletes `orders` and declares `report_requests` in its place, with
  // no ids. Both entries get the positional id 1, the old name is gone and the
  // new one is new.
  //
  // An id the author never wrote is not evidence of identity (DEC-227): without
  // an explicit id, a name change is a drop and a create, and a populated table
  // is never dropped by a boot.
  // ============================================================================

  test(
    'MIGRATION-TABLE-IDENTITY-009: should refuse to replace a populated table in an id-less config, naming the table whose rows would go (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `orders` table in a config that declares no table ids
      const options = { databaseEngine: 'postgres' as const }
      const orders = {
        name: 'orders',
        fields: [
          { name: 'reference', type: 'single-line-text' as const, required: true },
          { name: 'amount', type: 'number' as const },
        ],
      }
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              ...orders,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      )
      await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: the author replaces it with a different table, `report_requests`
      const failure = await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              name: 'report_requests',
              fields: [
                { name: 'requester', type: 'single-line-text' as const, required: true },
                { name: 'topic', type: 'single-line-text' as const },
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
        },
        options
      ).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused, and the refusal names `orders` — the table
      // whose rows a drop would delete — rather than a column drop on the
      // table the author just added
      expect(failure).toBeDefined()
      expect(failure).toMatch(/\borders\b/)
      expect(failure).not.toMatch(/Dropping column\(s\)/)

      // THEN: `orders` and its rows are untouched
      const order = await executeQuery(`SELECT reference, amount FROM orders LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(Number(order.amount)).toBe(180)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-010: should not move rows into a same-shaped table that replaces a populated one in an id-less config (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `orders` table in a config that declares no table ids
      const options = { databaseEngine: 'sqlite' as const }
      const fields = [
        { name: 'reference', type: 'single-line-text' as const, required: true },
        { name: 'amount', type: 'number' as const },
      ]
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              name: 'orders',
              fields,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      )
      await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: the author replaces it with `report_requests`, which happens to
      // declare the same columns
      const failure = await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              name: 'report_requests',
              fields,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        },
        options
      ).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused rather than guessing a rename, and the
      // refusal names `orders` and points at the `id` that makes a rename explicit
      expect(failure).toBeDefined()
      expect(failure).toMatch(/\borders\b/)
      expect(failure).toMatch(/\bid\b/)

      // THEN: the order is still in `orders`, and no table holds it under the new name
      const order = await executeQuery(`SELECT reference FROM orders LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      const moved = await executeQuery(
        `SELECT COUNT(*) as count FROM sqlite_master WHERE type = 'table' AND name = 'report_requests'`
      )
      expect(Number(moved.count)).toBe(0)
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-011: should rename a table whose many-to-many links are populated, carrying the links, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: `orders` (id 1) declares a many-to-many `clients`; order
        // ORD-1042 is linked to Acme and Globex
        // WHEN: `orders` is renamed `report_requests` under id 1
        // THEN: the boot succeeds, the order still reads both clients, and the
        // links sit in `report_requests_clients`
        await expectLinksToFollowATableRename(
          { startServerWithSchema, executeQuery, request },
          dialect,
          {
            orders: 'report_requests',
            clients: 'clients',
            junction: 'report_requests_clients',
          }
        )
      }
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-012: should rename the table a many-to-many links to, carrying the links, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the same two linked tables and links
        // WHEN: `clients` — the table the link points at — is renamed `accounts`
        // under id 2
        // THEN: the boot succeeds, the order still reads both linked records,
        // and the links sit in `orders_accounts`
        await expectLinksToFollowATableRename(
          { startServerWithSchema, executeQuery, request },
          dialect,
          {
            orders: 'orders',
            clients: 'accounts',
            junction: 'orders_accounts',
          }
        )
      }
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-013: should rename a table linked to itself many-to-many, carrying the links, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, request }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: `people` (id 1) links to itself through `mentors`; Katherine
        // has two mentors
        // WHEN: `people` is renamed `staff` under id 1
        // THEN: the boot succeeds and Katherine still reads both mentors
        await expectSelfLinksToFollowATableRename({ startServerWithSchema, request }, dialect)
      }
    }
  )

  test(
    'MIGRATION-TABLE-IDENTITY-014: should rename a populated table in place on PostgreSQL, keeping the same table rather than copying it',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `orders` (id 1) holds two orders
      // WHEN: it is renamed `report_requests` under id 1
      // THEN: the table keeps its object id — renamed, not rebuilt — and its rows
      await expectPlainRenameInPlace({ startServerWithSchema, executeQuery })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  //
  // Both dialects are exercised inline (rather than via `eachDialect`) to match
  // the sibling FK-safety regression and keep one worker slot per workflow.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION: developer adds a table to an existing app without disturbing the tables around it',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      const sqlite = { databaseEngine: 'sqlite' as const }
      const postgres = { databaseEngine: 'postgres' as const }

      await test.step('MIGRATION-TABLE-IDENTITY-001, MIGRATION-TABLE-IDENTITY-002: table inserted mid-array in an id-less config keeps every table its own rows', async () => {
        await startServerWithSchema(
          { name: 'content-app', tables: [authorsTable, postsTable, commentsTable] },
          sqlite
        )
        await seedContent(executeQuery)

        await startServerWithSchema(
          {
            name: 'content-app',
            tables: [authorsTable, metricsTable, postsTable, commentsTable],
          },
          sqlite
        )

        expect(await rowCount(executeQuery, 'posts')).toBe(1)
        expect(await rowCount(executeQuery, 'comments')).toBe(1)
        expect(await rowCount(executeQuery, 'metrics')).toBe(0)
        const post = await executeQuery(`SELECT title FROM posts LIMIT 1`)
        expect(post.title).toBe('Launch notes')
      })

      await test.step('MIGRATION-TABLE-IDENTITY-005: a foreign-key parent hit by the id shift keeps its name, rows, and constraint', async () => {
        const joined = await executeQuery(
          `SELECT posts.title as title, authors.name as author_name FROM posts JOIN authors ON posts.author = authors.id LIMIT 1`
        )
        expect(joined.author_name).toBe('Alice Martin')

        await expect(async () => {
          await executeQuery(
            `INSERT INTO posts (title, slug, body, author) VALUES ('Orphan', 'orphan', 'No parent.', 9999)`
          )
        }).rejects.toThrow(/FOREIGN KEY constraint failed|violates foreign key/i)
      })

      await test.step('MIGRATION-TABLE-IDENTITY-003, MIGRATION-TABLE-IDENTITY-004: a compatible-column insertion does not silently move rows', async () => {
        await startServerWithSchema(
          { name: 'blog-app', tables: [standalonePostsTable, notesTable] },
          postgres
        )
        await executeQuery([
          `INSERT INTO posts (title, body) VALUES ('Launch notes', 'We shipped.')`,
          `INSERT INTO notes (body, post) VALUES ('Internal memo', 1)`,
        ])

        await startServerWithSchema(
          { name: 'blog-app', tables: [standalonePostsTable, archiveTable, notesTable] },
          postgres
        )

        expect(await rowCount(executeQuery, 'notes')).toBe(1)
        const note = await executeQuery(`SELECT body FROM notes LIMIT 1`)
        expect(note.body).toBe('Internal memo')
        expect(await rowCount(executeQuery, 'archive')).toBe(0)
        const post = await executeQuery(`SELECT title FROM posts LIMIT 1`)
        expect(post.title).toBe('Launch notes')
      })

      await test.step('MIGRATION-TABLE-IDENTITY-006: renumbering explicit ids around a new table does not move rows', async () => {
        // The previous step's tables are not part of this app and still hold rows; a
        // boot never drops a populated table the config stopped declaring.
        await executeQuery([
          `DROP TABLE IF EXISTS notes CASCADE`,
          `DROP TABLE IF EXISTS archive CASCADE`,
          `DROP TABLE IF EXISTS posts CASCADE`,
        ])
        // One database is allocated per TEST, not per app, so every step here
        // inherits the previous step's stored snapshot and physical tables. This
        // step therefore uses names and ids no earlier step used: reusing them
        // would let the PREVIOUS step's snapshot supply the id match, and the
        // step would be measuring that accident instead of the id renumbering
        // it means to pin.
        const ledgerEntries = {
          id: 11,
          name: 'ledger_entries',
          fields: [
            { name: 'title', type: 'single-line-text' as const, required: true },
            { name: 'body', type: 'long-text' as const },
          ],
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }
        const ledgerMetrics = {
          ...metricsTable,
          id: 12,
          name: 'ledger_metrics',
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }
        const ledgerNotes = {
          id: 11,
          name: 'ledger_notes',
          fields: [
            { name: 'body', type: 'long-text' as const, required: true },
            {
              name: 'entry',
              type: 'relationship' as const,
              relatedTable: 'ledger_entries',
              relationType: 'many-to-one' as const,
            },
          ],
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }

        await startServerWithSchema(
          { name: 'ledger-app', tables: [ledgerEntries, ledgerMetrics] },
          postgres
        )
        await executeQuery([
          `INSERT INTO ledger_entries (title, body) VALUES ('Ledger entry', 'Recorded.')`,
        ])

        // A third table is inserted first and every id is renumbered to stay
        // sequential, so `ledger_metrics` surrenders id 12 and `ledger_entries`
        // is redeclared under an id that used to belong to another table.
        await startServerWithSchema(
          {
            name: 'ledger-app',
            tables: [
              ledgerNotes,
              {
                ...ledgerEntries,
                id: 12,
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
              {
                ...ledgerMetrics,
                id: 13,
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
          },
          postgres
        )

        const entry = await executeQuery(`SELECT title FROM ledger_entries LIMIT 1`)
        expect(entry.title).toBe('Ledger entry')
        expect(await rowCount(executeQuery, 'ledger_notes')).toBe(0)
      })

      await test.step('MIGRATION-TABLE-IDENTITY-007: a genuine rename under a stable id still moves the data', async () => {
        // The previous step's tables are not part of this app and still hold rows; a
        // boot never drops a populated table the config stopped declaring.
        await executeQuery([
          `DROP TABLE IF EXISTS ledger_notes CASCADE`,
          `DROP TABLE IF EXISTS ledger_metrics CASCADE`,
          `DROP TABLE IF EXISTS ledger_entries CASCADE`,
        ])
        const catalog = {
          id: 1,
          name: 'products',
          fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }
        await startServerWithSchema({ name: 'catalog-app', tables: [catalog] }, postgres)
        await executeQuery([`INSERT INTO products (label) VALUES ('Widget')`])

        await startServerWithSchema(
          {
            name: 'catalog-app',
            tables: [
              {
                ...catalog,
                name: 'items',
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
          },
          postgres
        )

        const item = await executeQuery(`SELECT label FROM items LIMIT 1`)
        expect(item.label).toBe('Widget')
        const oldTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'products'`
        )
        expect(Number(oldTable.count)).toBe(0)
      })

      await test.step('MIGRATION-TABLE-IDENTITY-008: an ambiguous name swap is refused, naming both tables', async () => {
        const left = {
          id: 1,
          name: 'products',
          fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }
        const right = {
          id: 2,
          name: 'services',
          fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
          permissions: {
            read: 'all',
            comment: 'all',
            create: 'all',
            update: 'all',
            delete: 'all',
          } as const,
        }
        await startServerWithSchema({ name: 'swap-app', tables: [left, right] }, postgres)
        await executeQuery([
          `INSERT INTO products (label) VALUES ('Widget')`,
          `INSERT INTO services (label) VALUES ('Consulting')`,
        ])

        const failure = await startServerWithSchema(
          {
            name: 'swap-app',
            tables: [
              {
                ...left,
                name: 'services',
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
              {
                ...right,
                name: 'products',
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
          },
          postgres
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )

        expect(failure).toBeDefined()
        expect(failure).toMatch(/\bproducts\b/)
        expect(failure).toMatch(/\bservices\b/)
        expect(failure).not.toMatch(/relation "\w+" already exists/)
      })

      {
        const { postgres, sqlite, ordersFields } =
          await test.step('MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-2: developer replaces a table in an id-less config and no row changes table', async () => {
            const postgres = { databaseEngine: 'postgres' as const }
            const sqlite = { databaseEngine: 'sqlite' as const }
            const ordersFields = [
              { name: 'reference', type: 'single-line-text' as const, required: true },
              { name: 'amount', type: 'number' as const },
            ]

            return { postgres, sqlite, ordersFields }
          })

        await test.step('MIGRATION-TABLE-IDENTITY-009: replacing a populated table is refused, naming the table whose rows would go', async () => {
          await startServerWithSchema(
            {
              name: 'ops-app',
              tables: [
                {
                  name: 'orders',
                  fields: ordersFields,
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
            },
            { ...postgres, freshDatabase: true }
          )
          await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

          const failure = await startServerWithSchema(
            {
              name: 'ops-app',
              tables: [
                {
                  name: 'report_requests',
                  fields: [
                    { name: 'requester', type: 'single-line-text' as const, required: true },
                    { name: 'topic', type: 'single-line-text' as const },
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
            },
            postgres
          ).then(
            () => undefined,
            (error: unknown) => String(error)
          )

          expect(failure).toMatch(/\borders\b/)
          expect(failure).not.toMatch(/Dropping column\(s\)/)
          expect(await rowCount(executeQuery, 'orders')).toBe(1)
        })

        await test.step('MIGRATION-TABLE-IDENTITY-010: a same-shaped replacement does not take the old table rows', async () => {
          await startServerWithSchema(
            {
              name: 'ops-app',
              tables: [
                {
                  name: 'orders',
                  fields: ordersFields,
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
            },
            sqlite
          )
          await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

          const failure = await startServerWithSchema(
            {
              name: 'ops-app',
              tables: [
                {
                  name: 'report_requests',
                  fields: ordersFields,
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
            },
            sqlite
          ).then(
            () => undefined,
            (error: unknown) => String(error)
          )

          expect(failure).toMatch(/\borders\b/)
          expect(failure).toMatch(/\bid\b/)
          expect(await rowCount(executeQuery, 'orders')).toBe(1)
        })
      }

      {
        await test.step('MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-3: developer renames tables joined by a many-to-many and every link follows — MIGRATION-TABLE-IDENTITY-011: renaming the table that declares the link carries the links (sqlite)', async () => {
          await expectLinksToFollowATableRename(
            {
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              executeQuery,
              request,
            },
            'sqlite',
            {
              orders: 'report_requests',
              clients: 'clients',
              junction: 'report_requests_clients',
            }
          )
        })

        await test.step('MIGRATION-TABLE-IDENTITY-012: renaming the table the link points at carries the links (postgres)', async () => {
          await expectLinksToFollowATableRename(
            { startServerWithSchema, executeQuery, request },
            'postgres',
            {
              orders: 'orders',
              clients: 'accounts',
              junction: 'orders_accounts',
            }
          )
        })
      }

      {
        await test.step('MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-4: developer renames tables — one linked to itself, one populated — and each stays the same table — MIGRATION-TABLE-IDENTITY-013: a self-linked table carries its links through a rename (sqlite)', async () => {
          await expectSelfLinksToFollowATableRename(
            { startServerWithSchema: freshOnFirstBoot(startServerWithSchema), request },
            'sqlite'
          )
        })

        await test.step('MIGRATION-TABLE-IDENTITY-014: a plain rename keeps the same table on PostgreSQL', async () => {
          await expectPlainRenameInPlace({ startServerWithSchema, executeQuery })
        })
      }
    }
  )
})
