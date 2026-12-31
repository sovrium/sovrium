/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Records List — Listing, Sorting and Field Selection
 *
 * This file owns the shape of the result set a plain LIST request returns: which rows come back and
 * in what order, how the window is paged, and which columns the caller gets. Views, grouping,
 * aggregation and filter binding live in the sibling
 * views-grouping-aggregation-and-filter-safety.spec.ts; `page`/`q` and the text-matching contract
 * live in server-side-paging-and-search.spec.ts.
 *
 * Soft Delete Behavior:
 * - By default, soft-deleted records (deleted_at IS NOT NULL) are excluded
 * - Use includeDeleted=true query param to include soft-deleted records
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression test - ONE optimized workflow over a unioned tables[] boot
 */

/**
 * Shared fixture for LIST-048 / LIST-049 — a table carrying a native
 * many-to-many column, which is the one field shape with NO column on the read
 * relation. Its links are supplied after the fact from the junction table, so
 * it is both the column a trim must be able to DROP (-048) and the column a
 * projection must not try to SELECT (-049).
 *
 * Table ids 55/56 keep this fixture disjoint from every other app in the file:
 * a reused table id is read as a RENAME on a later boot in the same worker.
 *
 * The `as const` on the WHOLE object is load-bearing rather than stylistic. A
 * hoisted app constant widens `auth.strategies` to a plain array, while the
 * schema declares it a NON-EMPTY tuple, so per-property `as const` typechecks
 * inside an inline literal and fails the moment the same object is lifted to a
 * shared binding.
 */
const M2M_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 55,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
          reciprocalField: 'articles',
        },
      ],
    },
    {
      id: 56,
      name: 'tags',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'articles',
          type: 'relationship',
          relatedTable: 'articles',
          relationType: 'many-to-many',
          reciprocalField: 'tags',
        },
      ],
    },
  ],
} as const

/** Create a tag through the records API and return its id. */
const createTag = async (request: APIRequestContext, label: string): Promise<string> => {
  const response = await request.post('/api/tables/tags/records', { data: { fields: { label } } })
  expect(response.status()).toBe(201)
  return String((await response.json()).id)
}

/** Create an article linked to `tagIds` through the records API. */
const createArticle = async (
  request: APIRequestContext,
  title: string,
  tagIds: readonly string[]
): Promise<string> => {
  const response = await request.post('/api/tables/articles/records', {
    data: { fields: { title, tags: [...tagIds] } },
  })
  expect(response.status()).toBe(201)
  return String((await response.json()).id)
}

/**
 * Shared fixture for the conditional-read specs (LIST-057 .. LIST-060): three
 * invoices a member may read in full. Table id 80 is disjoint from every other
 * app in this file.
 */
const INVOICES_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 80,
      name: 'invoices',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'number' },
      ],
    },
  ],
} as const

const seedInvoices = (executeQuery: (sql: string) => Promise<unknown>) =>
  executeQuery(
    "INSERT INTO invoices (customer, amount) VALUES ('Acme Corp', 1200), ('Globex', 860), ('Initech', 4300)"
  )

/**
 * A task list where each sortable column is left empty on exactly one task, so
 * the place of the empty value is unambiguous in every sort.
 */
const triageApp = {
  name: 'triage-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'priority', type: 'integer' as const },
        { id: 3, name: 'owner', type: 'single-line-text' as const },
        { id: 4, name: 'due', type: 'date' as const },
      ],
    },
  ],
} as const

const TRIAGE_TASKS = [
  { title: 'Invoice run', priority: 2, owner: 'Zoe', due: '2026-10-02' },
  { title: 'Backlog grooming', priority: null, owner: 'Adam', due: '2026-10-05' },
  { title: 'Security review', priority: 1, owner: null, due: '2026-10-01' },
  { title: 'Office move', priority: 3, owner: 'Max', due: null },
] as const

/** For each sort, the order the titles must come back in: the empty value last. */
const NULLS_LAST_ORDERS = [
  ['priority:asc', ['Security review', 'Invoice run', 'Office move', 'Backlog grooming']],
  ['priority:desc', ['Office move', 'Invoice run', 'Security review', 'Backlog grooming']],
  ['owner:asc', ['Backlog grooming', 'Office move', 'Invoice run', 'Security review']],
  ['owner:desc', ['Invoice run', 'Office move', 'Backlog grooming', 'Security review']],
  ['due:asc', ['Security review', 'Invoice run', 'Backlog grooming', 'Office move']],
  ['due:desc', ['Backlog grooming', 'Invoice run', 'Security review', 'Office move']],
] as const

const sortedTitles = async (request: APIRequestContext, sort: string): Promise<string[]> => {
  const response = await request.get(`/api/tables/tasks/records?sort=${sort}`)
  expect(response.status(), sort).toBe(200)
  const { records } = (await response.json()) as { records: { fields: { title: string } }[] }
  return records.map((record) => record.fields.title)
}

const LABELS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 60,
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
      id: 61,
      name: 'channels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated' },
    },
    {
      id: 62,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        // Declares a label the viewer may NOT read.
        {
          id: 2,
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'email',
        },
        // Declares a label everyone who reads the table may read — the
        // control that proves labels still resolve for the same caller.
        {
          id: 3,
          name: 'editor',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        // Declares NO label: only a request can ask for one.
        {
          id: 4,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
        },
        // Declares NO label either, and points at the admin-only column.
        {
          id: 5,
          name: 'reviewer',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
        },
      ],
      // Declaring `permissions.fields` switches the table off the built-in
      // viewer defaults (which strip every column but `name`/`title`), so
      // the viewer reads the relationship KEYS here and the only thing left
      // to decide is the label behind them.
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'author', read: 'authenticated' }],
      },
    },
  ],
} as const

const SEED_LABELS = [
  "INSERT INTO authors (id, name, email) VALUES (1, 'Mireille Baptiste', 'mireille@redaction.example')",
  "INSERT INTO channels (id, name) VALUES (30, 'Zoom'), (31, 'Téléphone')",
  "INSERT INTO posts (title, author, editor, channel, reviewer) VALUES ('Budget 2027', 1, 1, 30, 1)",
]

test.describe('US-RECORDS-API-FILTERING-SORTING-LISTING: Listing, Sorting and Field Selection', () => {
  test.describe('Basic pagination', () => {
    test(
      'API-TABLES-RECORDS-LIST-001: should return 200 with array of 3 records and pagination',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'projects' with 3 records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', default: 'active' },
                { id: 3, name: 'priority', type: 'integer', default: 1 },
                { id: 4, name: 'created_at', type: 'created-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO projects (name, status, priority)
          VALUES
            ('Project Alpha', 'active', 5),
            ('Project Beta', 'completed', 3),
            ('Project Gamma', 'active', 4)
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests all records
        const response = await request.get('/api/tables/1/records', {})

        // THEN: Returns 200 with array of 3 records and pagination metadata
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('records')
        expect(data).toHaveProperty('pagination')
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-002: should return 404 Not Found',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A running server with no table ID 9999
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests records from non-existent table
        const response = await request.get('/api/tables/9999/records', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-003: should return 200 with only 2 active records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with 5 records (2 active, 3 completed)
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (name, status)
          VALUES
            ('Task 1', 'active'),
            ('Task 2', 'active'),
            ('Task 3', 'completed'),
            ('Task 4', 'completed'),
            ('Task 5', 'completed')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests records with filter for status=active
        const response = await request.get('/api/tables/2/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: 'active' }],
            }),
          },
        })

        // THEN: Returns 200 with only 2 active records
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.records).toHaveLength(2)
        expect(data.pagination.total).toBe(2)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-004: should return 200 with records in descending priority order',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with 3 records having different priorities
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'priority', type: 'integer' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO projects (name, priority)
          VALUES
            ('Low Priority', 1),
            ('High Priority', 5),
            ('Medium Priority', 3)
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests records sorted by priority descending
        const response = await request.get('/api/tables/3/records', {
          params: {
            sort: 'priority:desc',
          },
        })

        // THEN: Returns 200 with records in descending priority order
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.records).toHaveLength(3)
        expect(data.records[0].fields.priority).toBe(5)
        expect(data.records[1].fields.priority).toBe(3)
        expect(data.records[2].fields.priority).toBe(1)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-005: should return 200 with records containing only specified fields',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with multiple fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'users',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'phone', type: 'phone-number' },
                { id: 4, name: 'address', type: 'long-text' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO users (name, email, phone, address)
          VALUES ('John Doe', 'john@example.com', '555-0100', '123 Main St')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests only specific fields
        const response = await request.get('/api/tables/4/records', {
          params: {
            fields: 'id,name,email',
          },
        })

        // THEN: Returns 200 with records containing only specified fields
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.records).toHaveLength(1)
        expect(data.records[0]).toHaveProperty('id')
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).toHaveProperty('email')
        expect(data.records[0].fields).not.toHaveProperty('phone')
        expect(data.records[0].fields).not.toHaveProperty('address')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-006: should return 200 with records 41-60 and correct pagination',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with 100 records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'items',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })

        const insertValues = Array.from({ length: 100 }, (_, i) => `('Item ${i + 1}')`).join(',')
        await executeQuery(`INSERT INTO items (name) VALUES ${insertValues}`)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests with limit=20 and offset=40
        const response = await request.get('/api/tables/5/records', {
          params: {
            limit: '20',
            offset: '40',
          },
        })

        // THEN: Returns 200 with records 41-60 and correct pagination
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.records).toHaveLength(20)
        expect(data.pagination.total).toBe(100)
        expect(data.pagination.limit).toBe(20)
        expect(data.pagination.offset).toBe(40)
      }
    )
  })

  test.describe('Sorting records', () => {
    test(
      'API-TABLES-RECORDS-LIST-009: sorts by single field ascending',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records in non-alphabetical order
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO contacts (name) VALUES ('Charlie'), ('Alice'), ('Bob')
        `)

        // WHEN: Records are fetched with ascending sort on name
        const response = await request.get('/api/tables/1/records?sort=name:asc')

        // THEN: Records are returned in ascending alphabetical order
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Alice')
        expect(data.records[1].fields.name).toBe('Bob')
        expect(data.records[2].fields.name).toBe('Charlie')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-010: sorts by single field descending',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO contacts (name) VALUES ('Alice'), ('Charlie'), ('Bob')
        `)

        // WHEN: Records are fetched with descending sort on name
        const response = await request.get('/api/tables/1/records?sort=name:desc')

        // THEN: Records are returned in descending alphabetical order
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Charlie')
        expect(data.records[2].fields.name).toBe('Alice')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-011: supports multiple sort fields (primary, secondary)',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records that have same values in the primary sort field
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'employees',
              fields: [
                { id: 1, name: 'department', type: 'single-line-text' },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO employees (department, name) VALUES
            ('Engineering', 'Zara'), ('Engineering', 'Alice'), ('Sales', 'Bob')
        `)

        // WHEN: Records are fetched with primary sort on department and secondary on name
        const response = await request.get('/api/tables/1/records?sort=department:asc,name:asc')

        // THEN: Records are sorted by department first, then by name within same department
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Alice')
        expect(data.records[1].fields.name).toBe('Zara')
        expect(data.records[2].fields.name).toBe('Bob')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-012: returns the 404 a hidden field gets for a sort on a field the table does not have',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with defined fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Records are fetched with an invalid sort field
        const response = await request.get('/api/tables/1/records?sort=nonexistent_field:asc')

        // THEN: 404, the answer a sort on a field the caller may not read gets,
        // so a missing field and a hidden one answer alike (DEC-254)
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    /**
     * -053 and -054 pin the order of a list request that asks for NO order.
     *
     * Without a default, an unsorted list is a bare `SELECT ... FROM t` and the row sequence is
     * whatever the storage engine happens to scan. On PostgreSQL an UPDATE writes a NEW tuple at
     * the end of the heap under MVCC, so a rewritten row deterministically MOVES to the end of the
     * next unsorted read. So the list has a default order, which the grid relies on after a fill
     * (`APP-PAGES-DATATABLE-FILL-006`).
     *
     * Both tests therefore EDIT a row between two reads. A pair of reads with
     * no write in between would agree by luck on a small table and prove
     * nothing.
     */
    test(
      'API-TABLES-RECORDS-LIST-053: an unsorted list keeps one order across calls, including after a row is rewritten',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: five tasks, inserted in a known sequence
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', default: 'todo' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (title, status) VALUES
            ('Draft the brief', 'todo'),
            ('Book the venue', 'todo'),
            ('Confirm catering', 'todo'),
            ('Send invitations', 'todo'),
            ('Print the badges', 'todo')
        `)

        const listIds = async (): Promise<readonly string[]> => {
          const response = await request.get('/api/tables/7/records')
          expect(response.status()).toBe(200)
          return (await response.json()).records.map((r: { id: string }) => String(r.id))
        }

        // WHEN: the list is read with no `sort` parameter
        const firstRead = await listIds()

        // THEN: it comes back in ascending id order — the order the records
        // were created in, which is the only order a caller who asked for
        // none can reasonably be given.
        expect(firstRead).toEqual(['1', '2', '3', '4', '5'])

        // WHEN: a row in the MIDDLE is rewritten, on a column nobody sorted by
        const update = await request.patch('/api/tables/7/records/3', {
          data: { fields: { status: 'in-progress' } },
        })
        expect(update.status()).toBe(200)

        // THEN: the order is unchanged. Without a default ORDER BY the
        // rewritten row 3 would land last.
        const secondRead = await listIds()
        expect(secondRead).toEqual(['1', '2', '3', '4', '5'])
        expect(secondRead).toEqual(firstRead)
      }
    )

    /**
     * -054 is wrapped in `eachDialect` because a default ORDER BY meets
     * pagination here, and that intersection is where the two engines differ on this route: SQLite
     * rejects a bare `OFFSET` and needs the `LIMIT -1 OFFSET n` sentinel that -043 exists to guard.
     * A clause added ahead of `LIMIT`/`OFFSET` is emitted into the same statement, so proving the
     * partition on PostgreSQL alone would leave the default engine unobserved.
     */
    eachDialect(
      'API-TABLES-RECORDS-LIST-054 default order under paging',
      (dialect: DatabaseDialect) => {
        test(
          'API-TABLES-RECORDS-LIST-054: paging an unsorted list partitions the rows, with no duplicate and no dropped row',
          { tag: ['@spec', '@domain:records-api'] },
          async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
            // GIVEN: five tasks and a page size of two — three pages, the last
            // one short, so a row that moves between pages cannot hide inside a
            // full final page.
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 8,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text', required: true },
                      { id: 2, name: 'status', type: 'single-line-text', default: 'todo' },
                    ],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            await executeQuery(`
            INSERT INTO tasks (title, status) VALUES
              ('Draft the brief', 'todo'),
              ('Book the venue', 'todo'),
              ('Confirm catering', 'todo'),
              ('Send invitations', 'todo'),
              ('Print the badges', 'todo')
          `)

            const pageThrough = async (): Promise<readonly string[]> => {
              const pages = await Promise.all(
                [0, 2, 4].map(async (offset) => {
                  const response = await request.get(
                    `/api/tables/8/records?limit=2&offset=${offset}`
                  )
                  expect(response.status()).toBe(200)
                  return (await response.json()).records.map((r: { id: string }) => String(r.id))
                })
              )
              return pages.flat()
            }

            // WHEN: the caller walks every page of an unsorted list
            expect(await pageThrough()).toEqual(['1', '2', '3', '4', '5'])

            // WHEN: the row on the FIRST page is rewritten
            const update = await request.patch('/api/tables/8/records/1', {
              data: { fields: { status: 'done' } },
            })
            expect(update.status()).toBe(200)

            // THEN: the walk still visits each record exactly once, in the same
            // sequence. Without a default ORDER BY the rewritten row would leave page one and
            // reappear on the last page, so the caller would read one record twice and miss
            // another.
            const afterUpdate = await pageThrough()
            expect(afterUpdate).toEqual(['1', '2', '3', '4', '5'])
            expect(new Set(afterUpdate).size).toBe(5)
          }
        )
      }
    )
  })

  test.describe('Field selection', () => {
    test(
      'API-TABLES-RECORDS-LIST-013: returns only specified fields in response',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with multiple fields and existing records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(
          "INSERT INTO contacts (name, email, phone) VALUES ('Alice', 'alice@test.example', '555-0100')"
        )

        // WHEN: Records are fetched with field selection for name and email only
        const response = await request.get('/api/tables/1/records?fields=name,email')

        // THEN: Response includes only name and email, not phone
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).toHaveProperty('email')
        expect(data.records[0].fields).not.toHaveProperty('phone')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-014: always includes id field regardless of selection',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(
          "INSERT INTO contacts (name, email) VALUES ('Alice', 'alice@test.example')"
        )

        // WHEN: Fields selection does not include id
        const response = await request.get('/api/tables/1/records?fields=name')

        // THEN: id is still included in each record
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0]).toHaveProperty('id')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-015: omits a field name the table does not have, as it omits a field the caller may not read',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with defined fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO contacts (name) VALUES ('Alice')")

        // WHEN: Records are fetched with a non-existent field name
        const response = await request.get('/api/tables/1/records?fields=nonexistent')

        // THEN: 200 with the name omitted, as a field the caller may not read is
        // (LIST-016), so the two answer alike (DEC-254)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.map((record: { fields: unknown }) => record.fields)).toEqual([{}])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-016: excludes fields user lacks read permission for',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with field-level read permissions restricted to admin
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'number' },
              ],
              permissions: {
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        })
        await createAuthenticatedUser() // member role by default
        await executeQuery("INSERT INTO employees (name, salary) VALUES ('Alice', 90000)")

        // WHEN: A member requests fields including salary
        const response = await request.get('/api/tables/1/records?fields=name,salary')

        // THEN: salary is excluded from the response (member lacks read permission)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).not.toHaveProperty('salary')
      }
    )
  })

  // ==========================================================================
  // Relationship labels (`_display`) — who may see them, and asking for one
  //
  // A relationship column stores the related row's key; the records list adds
  // the human label beside it under `_display` when the field declares a
  // `displayField`.
  // -055 the label follows the caller's right to read the related field, so a field-level `read:
  // ['admin']` on `authors.email` holds on `/api/tables/authors/records` and through
  // `posts._display.author` alike.
  // -056 a page may ask for a label the table did not declare. The grid names one per column
  // (`columns[].displayField`) and forwards it as `?labels=<field>:<relatedField>`; the list
  // resolves it under the same permission rule, keeps the stored key, and drops a pair it cannot
  // honour instead of failing the page — a typo shows the key.
  //
  // Table ids 60..62 are disjoint from every other fixture in this file (a
  // reused id is read as a table RENAME on a later boot in the same worker).
  // ==========================================================================
  test.describe('Relationship labels', () => {
    test(
      'API-TABLES-RECORDS-LIST-055: a relationship label is left out for a caller who may not read the field it comes from, and kept for one who may',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        request,
        executeQuery,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
      }) => {
        // GIVEN: `posts.author` labels its key with `authors.email`, a column
        // only admins may read; `posts.editor` labels with `authors.name`,
        // which every reader of the table may read
        await startServerWithSchema(LABELS_APP)
        await executeQuery(SEED_LABELS)

        // WHEN: a viewer lists the posts
        await createAuthenticatedViewer({ email: 'viewer@redaction.example' })
        const asViewer = await request.get('/api/tables/62/records')

        // THEN: the viewer gets the stored key and no email behind it.
        expect(asViewer.status()).toBe(200)
        const viewerRecord = (await asViewer.json()).records[0]
        expect(String(viewerRecord.fields.author)).toBe('1')
        expect(viewerRecord._display?.author).toBeUndefined()
        expect(JSON.stringify(viewerRecord)).not.toContain('mireille@redaction.example')

        // AND: the readable label on the same row still resolves, so the rule is a per-field
        // permission check and not "no labels for viewers"
        expect(viewerRecord._display?.editor).toBe('Mireille Baptiste')

        // WHEN: an admin lists the same posts
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin@redaction.example' })
        const asAdmin = await request.get('/api/tables/62/records')

        // THEN: the admin, who may read the email, gets it as the label
        expect(asAdmin.status()).toBe(200)
        const adminRecord = (await asAdmin.json()).records[0]
        expect(adminRecord._display?.author).toBe('mireille@redaction.example')
        expect(String(adminRecord.fields.author)).toBe('1')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-056: ?labels= asks for a label the table did not declare, keeps the stored key, and drops a pair it cannot honour',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: `posts.channel` declares no displayField, so a plain list
        // carries no label for it
        await startServerWithSchema(LABELS_APP)
        await executeQuery(SEED_LABELS)
        await createAuthenticatedUser({ email: 'member@redaction.example' })
        const plain = (await (await request.get('/api/tables/62/records')).json()).records[0]
        expect(plain._display?.channel).toBeUndefined()

        // WHEN: the list is asked for the channel's name
        const asked = await request.get('/api/tables/62/records?labels=channel:name')

        // THEN: the label arrives beside the key, and the key is untouched —
        // filters, sorting and editors keep working on what is stored
        expect(asked.status()).toBe(200)
        const record = (await asked.json()).records[0]
        expect(record._display?.channel).toBe('Zoom')
        expect(String(record.fields.channel)).toBe('30')

        // WHEN: the pair names a column the related table does not have, or a
        // field that is not a relationship
        const typo = await request.get('/api/tables/62/records?labels=channel:nom,title:name')

        // THEN: the request still succeeds and the key stands — a misspelling
        // costs the label, never the page
        expect(typo.status()).toBe(200)
        const typoRecord = (await typo.json()).records[0]
        expect(typoRecord._display?.channel).toBeUndefined()
        expect(typoRecord._display?.title).toBeUndefined()
        expect(String(typoRecord.fields.channel)).toBe('30')

        // WHEN: the pair names a column this member may not read
        const guarded = await request.get('/api/tables/62/records?labels=reviewer:email')

        // THEN: asking does not widen what the caller may see — the same rule
        // as a declared label (-055)
        expect(guarded.status()).toBe(200)
        const guardedRecord = (await guarded.json()).records[0]
        expect(guardedRecord._display?.reviewer).toBeUndefined()
        expect(JSON.stringify(guardedRecord)).not.toContain('mireille@redaction.example')
      }
    )

    /**
     * -089 runs on both dialects: the label is read by a statement of its own,
     * one per (table, column) pair, and the trash is a column that statement
     * has to name on each engine.
     */
    eachDialect('API-TABLES-RECORDS-LIST-091 labels skip the trash', (dialect: DatabaseDialect) => {
      test(
        'API-TABLES-RECORDS-LIST-091: a relationship label is not drawn from a linked record in the trash, with or without includeDeleted: the cell shows its stored key, as for a key whose record does not exist, while a live linked record keeps its label',
        { tag: ['@spec', '@domain:records-api'] },
        async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
          // GIVEN: two posts, one linked to a live channel, the other to a
          // channel then moved to the trash
          await startServerWithSchema(LABELS_APP, { databaseEngine: dialect })
          await executeQuery(SEED_LABELS)
          await executeQuery(
            "INSERT INTO posts (title, channel) VALUES ('Courrier des lecteurs', 31)"
          )
          await executeQuery('UPDATE channels SET deleted_at = CURRENT_TIMESTAMP WHERE id = 30')
          await createAuthenticatedUser({ email: 'member@redaction.example' })

          // CONTROL: the channel's own read answers as for a record that does
          // not exist
          expect((await request.get('/api/tables/61/records/30')).status()).toBe(404)

          for (const address of [
            '/api/tables/62/records?labels=channel:name',
            '/api/tables/62/records?labels=channel:name&includeDeleted=true',
          ]) {
            // WHEN: the list asks for each post's channel by name
            const response = await request.get(address)
            expect(response.status(), address).toBe(200)
            const byTitle = new Map(
              (
                (await response.json()).records as {
                  readonly fields: { readonly title: string; readonly channel: unknown }
                  readonly _display?: { readonly channel?: unknown }
                }[]
              ).map((record) => [record.fields.title, record] as const)
            )
            const shown = (title: string) => {
              const record = byTitle.get(title)
              return record?._display?.channel ?? String(record?.fields.channel)
            }

            // THEN: the live channel names its post
            expect(shown('Courrier des lecteurs'), address).toBe('Téléphone')
            // AND: the post linked to the trashed channel shows its stored key,
            // as a key whose record does not exist does, and the trashed
            // channel's name is nowhere in the answer
            expect(shown('Budget 2027'), address).toBe('30')
            expect(JSON.stringify([...byTitle.values()]), address).not.toContain('Zoom')
          }
        }
      )
    })
  })

  // ==========================================================================
  // SQL pushdown and projection (DEC-110, LIST-043..049)
  //
  // Pagination and field selection run in SQL: `limit`/`offset` are a bound LIMIT/OFFSET clause and
  // `fields` is a projected select list. -043, -044, -045 and -049 each guard the shape where a
  // broken pushdown still looks correct on page 1. -046, -047 and -048 hold what the `fields`
  // selection returns: they run through the same projected selection path.
  //
  // Table ids here start at 50 and are unique per test. Each test boots its own
  // server, but a table id reused across two app fixtures is read as a table
  // RENAME on a later boot in the same worker and can die on a destructive
  // column drop, so the ids are kept disjoint from the 1..7 range the rest of
  // this file uses rather than relying on boot isolation.
  // ==========================================================================
  test.describe('SQL pushdown and projection', () => {
    /**
     * -043 is wrapped in `eachDialect` because the two engines disagree about the clause it guards:
     * SQLite rejects a bare `OFFSET` and needs the `LIMIT -1 OFFSET n` sentinel, while PostgreSQL
     * accepts it. The suite defaults to PostgreSQL and the shipped default engine is SQLite.
     *
     * The bare-`?offset=` request at the end of the body is what makes that
     * wrapping load-bearing. The read pushes `limit ?? DEFAULT_PAGE_SIZE` rather than a bare
     * `limit`, so it never emits an unaccompanied OFFSET; forwarding `config.limit` verbatim would,
     * and would fail ONLY on SQLite. Without this request the dialect lane would cost a boot and
     * observe nothing the PostgreSQL lane does not.
     */
    eachDialect('API-TABLES-RECORDS-LIST-043 SQL pagination', (dialect: DatabaseDialect) => {
      test(
        'API-TABLES-RECORDS-LIST-043: applies limit and offset in SQL - page 2 shares no row with page 1 and is contiguous with it',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
          // GIVEN: twelve rows with a total, NULL-free ordering key. Twelve at a
          // page size of four is three full pages, so a double-slice — SQL
          // applying OFFSET and `applyPagination` then slicing the already
          // offset page again — returns EMPTY for pages 2 and 3 while page 1
          // stays perfect. Asserting page 1 alone would not see it.
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 50,
                  name: 'catalogue',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          await executeQuery(
            `INSERT INTO catalogue (name) VALUES ${Array.from(
              { length: 12 },
              (_unused, index) => `('Item ${String(index + 1).padStart(2, '0')}')`
            ).join(', ')}`
          )

          const namesAt = async (query: string): Promise<readonly string[]> => {
            const response = await request.get(`/api/tables/50/records?${query}`)
            // The status assertion is not ceremony: on SQLite a malformed
            // pagination clause is a syntax error and a 500, which would
            // otherwise read as "the page returned no rows".
            expect(response.status()).toBe(200)
            const body = await response.json()
            // AND: `total` is the whole table on every page — the count must be
            // taken over the unpaged filter, not over the returned window.
            expect(body.pagination.total).toBe(12)
            return body.records.map((record: { fields: { name: string } }) => record.fields.name)
          }

          // WHEN/THEN: the three pages tile the ordering exactly once each —
          // disjoint (no row repeats) and contiguous (no row is skipped).
          expect(await namesAt('sort=name:asc&limit=4&offset=0')).toEqual([
            'Item 01',
            'Item 02',
            'Item 03',
            'Item 04',
          ])
          expect(await namesAt('sort=name:asc&limit=4&offset=4')).toEqual([
            'Item 05',
            'Item 06',
            'Item 07',
            'Item 08',
          ])
          expect(await namesAt('sort=name:asc&limit=4&offset=8')).toEqual([
            'Item 09',
            'Item 10',
            'Item 11',
            'Item 12',
          ])

          // AND: an `offset` with NO `limit` still answers. This is the request
          // that must not compile to a bare `OFFSET` — legal on PostgreSQL,
          // a syntax error on SQLite. The default page size is 10, so skipping
          // eight of twelve rows leaves the last four.
          expect(await namesAt('sort=name:asc&offset=8')).toEqual([
            'Item 09',
            'Item 10',
            'Item 11',
            'Item 12',
          ])
        }
      )
    })

    test(
      'API-TABLES-RECORDS-LIST-044: reports the FILTERED count in pagination.total when q is supplied and the match set is larger than one page',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: twenty rows, twelve of which match 'Widget'.
        //
        // The seed is chosen so `total` cannot be reached by any of the three
        // wrong answers: 12 is not the table size (20), not the page size (5),
        // and not the returned row count (5). Its sibling LIST-032 already
        // covers a filtered `total`, but with a match set of NINE against a page
        // of TEN — so there `total === records.length`, and a pushdown that
        // counted the returned WINDOW instead of the filtered SET would pass it
        // unchanged.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 51,
              name: 'parts',
              fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(
          `INSERT INTO parts (label) VALUES ${[
            ...Array.from(
              { length: 12 },
              (_unused, index) => `('Widget ${String(index + 1).padStart(2, '0')}')`
            ),
            ...Array.from(
              { length: 8 },
              (_unused, index) => `('Gadget ${String(index + 1).padStart(2, '0')}')`
            ),
          ].join(', ')}`
        )

        // WHEN: the caller searches for a term matching twelve rows, one page at
        // a time
        const firstPage = await request.get(
          '/api/tables/51/records?q=Widget&sort=label:asc&limit=5&offset=0'
        )
        expect(firstPage.status()).toBe(200)
        const firstBody = await firstPage.json()

        // THEN: the window is a page while the count is the whole match set
        expect(firstBody.records).toHaveLength(5)
        expect(firstBody.pagination.total).toBe(12)
        expect(firstBody.pagination.totalPages).toBe(3)
        expect(firstBody.pagination.hasNextPage).toBe(true)

        // AND: the LAST page of the match set holds the remaining two rows —
        // 12 rows at a page size of 5 leaves a short final page, which a `total`
        // taken from the unfiltered table (20) would wrongly report as full.
        const lastPage = await request.get(
          '/api/tables/51/records?q=Widget&sort=label:asc&limit=5&offset=10'
        )
        expect(lastPage.status()).toBe(200)
        const lastBody = await lastPage.json()
        expect(
          lastBody.records.map((record: { fields: { label: string } }) => record.fields.label)
        ).toEqual(['Widget 11', 'Widget 12'])
        expect(lastBody.pagination.total).toBe(12)
        expect(lastBody.pagination.hasNextPage).toBe(false)

        // AND (control, same boot): the identical paged request WITHOUT `q`
        // reports the whole table. Without this the 12 above would also be
        // satisfied by a build that had simply lost eight rows.
        const unfiltered = await request.get('/api/tables/51/records?sort=label:asc&limit=5')
        expect(unfiltered.status()).toBe(200)
        expect((await unfiltered.json()).pagination.total).toBe(20)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-045: groups the WHOLE result set when groupBy is requested, not the returned page',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: twenty-four tickets in three deliberately UNEQUAL status
        // groups — 12 open, 8 pending, 4 closed. The inequality is the oracle:
        // the three counts sum to 24, and no page of 5 can produce them. A
        // `groupBy` computed over one page would report counts summing to 5 and
        // could not name all three statuses at all.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 52,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        const ticketRows = [
          ...Array.from({ length: 12 }, (_unused, index) => `('Open ${index + 1}', 'open')`),
          ...Array.from({ length: 8 }, (_unused, index) => `('Pending ${index + 1}', 'pending')`),
          ...Array.from({ length: 4 }, (_unused, index) => `('Closed ${index + 1}', 'closed')`),
        ].join(', ')
        await executeQuery(`INSERT INTO tickets (subject, status) VALUES ${ticketRows}`)

        // WHEN: a grouped request also asks for a small page
        const response = await request.get(
          '/api/tables/52/records?groupBy=status&sort=subject:asc&limit=5'
        )

        // THEN: the RECORDS are one page …
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(5)

        // … while the GROUPS describe the whole table. `computeGroupPartitions` reads the full set,
        // never the five rows of the page.
        const countByStatus = Object.fromEntries(
          data.groups.map((group: { name: string; count: number }) => [group.name, group.count])
        )
        expect(countByStatus).toEqual({ open: 12, pending: 8, closed: 4 })
        expect(data.groups).toHaveLength(3)
        expect(data.pagination.total).toBe(24)
      }
    )

    /**
     * -046, -047 and -048 hold the `fields` selection (DEC-110). Each carries its own control
     * assertion in the SAME boot — the untrimmed read, the unknown-name 400, the unselected `tags`
     * — so a build that lost the behaviour outright cannot pass them by making the trimmed half
     * vacuously true.
     */
    test(
      'API-TABLES-RECORDS-LIST-046: keeps createdBy and updatedBy on the envelope when fields is supplied',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, signIn }) => {
        // GIVEN: a table that DECLARES authorship columns. They are not
        // intrinsic — only `id`, `created_at`, `updated_at` and `deleted_at` are
        // created for every table — so without these two field declarations the
        // columns do not exist and the assertions below would be unreachable
        // rather than failing.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 53,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'summary', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' },
                { id: 4, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })

        // GIVEN: two real users, so "authorship holds A user id" cannot pass by
        // coincidence — Mia writes, Noah only exists.
        const { user: mia } = await createAuthenticatedUser({
          name: 'Mia',
          email: 'mia@example.com',
          password: 'MiaPass123!',
        })
        const { user: noah } = await createAuthenticatedUser({
          name: 'Noah',
          email: 'noah@example.com',
          password: 'NoahPass123!',
        })
        expect(mia.id).not.toBe(noah.id)
        // `createAuthenticatedUser` leaves the LAST user signed in and it SIGNS
        // UP, so returning to Mia goes through `signIn`.
        await signIn({ email: 'mia@example.com', password: 'MiaPass123!' })

        // GIVEN: a document Mia both created and last updated, so BOTH
        // authorship columns carry a value. `updated_by` is populated on write,
        // not on create, hence the PATCH.
        const created = await request.post('/api/tables/documents/records', {
          data: { fields: { title: 'Quarterly plan', summary: 'draft' } },
        })
        expect(created.status()).toBe(201)
        const documentId = (await created.json()).id
        const patched = await request.patch(`/api/tables/documents/records/${documentId}`, {
          data: { fields: { summary: 'final' } },
        })
        expect(patched.status()).toBe(200)

        // CONTROL FIRST, deliberately. The unselected read is what establishes
        // that both authorship columns are stamped and reach the envelope at
        // all. Asserted AFTER the trim it would never run on failure, and
        // "authorship is missing from a trimmed read" would be indistinguishable
        // from "authorship was never written" — a spec failing on its own setup
        // proves nothing.
        const untrimmed = await request.get('/api/tables/53/records')
        expect(untrimmed.status()).toBe(200)
        const untrimmedRecord = (await untrimmed.json()).records[0]
        expect(untrimmedRecord.createdBy).toBe(mia.id)
        expect(untrimmedRecord.updatedBy).toBe(mia.id)

        // WHEN: the same row is listed with a field selection that names neither
        // authorship column
        const trimmed = await request.get('/api/tables/53/records?fields=title')
        expect(trimmed.status()).toBe(200)
        const trimmedRecord = (await trimmed.json()).records[0]

        // THEN: authorship survives the trim. It lives at the ROOT of the
        // envelope beside `id`/`createdAt`/`updatedAt`, never inside `fields`,
        // so a selection over `fields` has no business dropping it.
        expect(trimmedRecord.createdBy).toBe(mia.id)
        expect(trimmedRecord.updatedBy).toBe(mia.id)
        // AND: the trim still did its job — the unrequested user column is gone.
        expect(trimmedRecord.fields).toHaveProperty('title')
        expect(trimmedRecord.fields).not.toHaveProperty('summary')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-047: accepts createdAt in fields and returns 200 carrying it, rather than 400',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a plain table with one row.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 54,
              name: 'notes',
              fields: [
                { id: 1, name: 'body', type: 'single-line-text', required: true },
                { id: 2, name: 'author', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO notes (body, author) VALUES ('Kickoff', 'Mia')")

        // WHEN: the caller names the two system fields the selection layer
        // already knows how to return
        const response = await request.get('/api/tables/54/records?fields=id,createdAt')

        // THEN: it is accepted. `validateFieldsParam` and `applyFieldSelection` share one
        // vocabulary: `id`, `createdAt` and `updatedAt`.
        expect(response.status()).toBe(200)
        const record = (await response.json()).records[0]
        expect(record).toHaveProperty('id')
        expect(record).toHaveProperty('createdAt')
        // AND: `createdAt` is a real timestamp rather than an absent key that
        // `toHaveProperty` would report on an explicit `undefined`.
        expect(Number.isNaN(Date.parse(String(record.createdAt)))).toBe(false)
        // AND: naming system fields did NOT smuggle the user columns back in.
        expect(record.fields).not.toHaveProperty('body')
        expect(record.fields).not.toHaveProperty('author')

        // AND (control, same boot): a name the table does not have selects
        // nothing — omitted, as a field the caller may not read is (DEC-254),
        // and it smuggles no user column back in.
        const bogus = await request.get('/api/tables/54/records?fields=id,nonexistent')
        expect(bogus.status()).toBe(200)
        expect((await bogus.json()).records[0].fields).toEqual({})
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-048: omits an unrequested many-to-many column from every record when fields is supplied',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: articles linked to tags by a native many-to-many relationship.
        await startServerWithSchema(M2M_APP)
        await createAuthenticatedUser()

        // GIVEN: two articles, each carrying a tag, so the absence below is
        // asserted over EVERY record rather than over a single lucky row.
        const tagId = await createTag(request, 'engineering')
        await createArticle(request, 'Building Sovrium', [tagId])
        await createArticle(request, 'Shipping Sovrium', [tagId])

        // WHEN: the caller selects only the title
        const response = await request.get('/api/tables/55/records?fields=title&sort=title:asc')

        // THEN: the m2m column is absent from every row. It has no base column,
        // so `enrichRecordsWithManyToMany` adds it AFTER selection, and must follow the requested
        // list rather than the table's declared m2m fields alone.
        expect(response.status()).toBe(200)
        const records = (await response.json()).records
        expect(records).toHaveLength(2)
        for (const record of records) {
          expect(record.fields).toHaveProperty('title')
          expect(record.fields).not.toHaveProperty('tags')
        }

        // AND (control, same boot): the identical read WITHOUT `fields` DOES
        // carry `tags`, with the link in it. Without this the absence above
        // would also pass on a build where the junction was never written, the
        // enrichment never ran, or the relationship never existed.
        const untrimmed = await request.get('/api/tables/55/records?sort=title:asc')
        expect(untrimmed.status()).toBe(200)
        const untrimmedRecords = (await untrimmed.json()).records
        expect(untrimmedRecords).toHaveLength(2)
        for (const record of untrimmedRecords) {
          expect((record.fields.tags ?? []).map(String)).toEqual([String(tagId)])
        }
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-049: returns a many-to-many field named in fields with its links, and does not error',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: the same articles/tags relationship, with one article linked to
        // two tags — two rather than one so an answer that returned a truncated
        // or singular link list is visible.
        await startServerWithSchema(M2M_APP)
        await createAuthenticatedUser()
        const engineeringId = await createTag(request, 'engineering')
        const releasesId = await createTag(request, 'releases')
        await createArticle(request, 'Building Sovrium', [engineeringId, releasesId])

        // WHEN: the m2m column is the one thing selected
        const response = await request.get('/api/tables/55/records?fields=tags')

        // THEN: it comes back with both links and nothing errors.
        //
        // This is the guard on the projection's EXCLUSION predicate. A
        // many-to-many field has no column on the read relation, so naming it
        // must strip it from the SELECT list and leave the enrichment to supply
        // it — emitting `SELECT "tags"` is a hard database error. The
        // neighbouring trap is using `shouldCreateDatabaseColumn` as that
        // predicate: it also returns false for lookup/rollup/count, which ARE
        // columns on the view being read, so it would silently drop requested
        // data instead.
        expect(response.status()).toBe(200)
        const records = (await response.json()).records
        expect(records).toHaveLength(1)
        expect([...records[0].fields.tags].map(String).sort()).toEqual(
          [String(engineeringId), String(releasesId)].sort()
        )
        // AND: nothing else came back with it — naming an m2m column is still a
        // selection, not an escape hatch to the whole row.
        expect(records[0].fields).not.toHaveProperty('title')
      }
    )
  })

  // ==========================================================================
  // Conditional reads: ETag and 304 (LIST-057 .. LIST-060)
  //
  // Every page load starts with an empty client cache, so a grid re-reads its
  // records on every visit. The browser can revalidate those reads for free —
  // a 304 with no body — once the list carries an ETag and a Cache-Control that
  // keeps the answer private and makes the browser ask before reusing it.
  //
  // Two properties matter as much as the 304 itself, and each has its own spec:
  // a write must change the tag (-059), and the tag must be taken over the
  // bytes THIS caller receives, after every permission step, so another role's
  // tag can never be answered 304 (-060).
  //
  // Every 304 below is paired with a request carrying a DIFFERENT tag that must
  // answer 200 with the rows. That control proves the session survived the
  // extra request header: an anonymous request would answer 401, so a 304 read
  // on its own could not be told apart from a request that never reached the
  // records at all.
  //
  // Table ids 80/81 are disjoint from every other app in this file.
  // ==========================================================================
  test.describe('Conditional reads', () => {
    test(
      'API-TABLES-RECORDS-LIST-057: a records list answers 200 with an ETag, Cache-Control private, no-cache and Vary Cookie, Authorization, and two identical reads by the same caller carry the same ETag',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: a member and three invoices
        await startServerWithSchema(INVOICES_APP)
        await createAuthenticatedUser({ email: 'list-057@example.com' })
        await seedInvoices(executeQuery)

        // WHEN: the same list is read twice with nothing changing in between
        const first = await request.get('/api/tables/80/records')
        const second = await request.get('/api/tables/80/records')

        // THEN: both are ordinary 200 answers carrying the three rows
        expect(first.status()).toBe(200)
        expect(second.status()).toBe(200)
        expect((await first.json()).records).toHaveLength(3)

        // AND: the answer carries a validator, and the same body gets the same one
        const etag = first.headers()['etag']
        expect(etag, 'the list must carry an ETag').toMatch(/^(W\/)?"[^"]+"$/)
        expect(second.headers()['etag']).toBe(etag)

        // AND: the answer is private (never stored by a shared cache) and the
        // browser must ask before reusing it — no max-age, so a read that
        // follows a write can never be served the old rows.
        const cacheControl = first.headers()['cache-control'] ?? ''
        expect(cacheControl).toContain('private')
        expect(cacheControl).toContain('no-cache')
        expect(cacheControl).not.toContain('public')
        expect(cacheControl).not.toMatch(/max-age=[1-9]/)

        // AND: a browser whose session changes never reuses the previous answer
        const vary = (first.headers()['vary'] ?? '').toLowerCase()
        expect(vary).toContain('cookie')
        expect(vary).toContain('authorization')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-058: a records list sent with its current ETag in If-None-Match answers 304 with an empty body, while a different ETag answers 200 with the records',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: a member who has already read the list once
        await startServerWithSchema(INVOICES_APP)
        await createAuthenticatedUser({ email: 'list-058@example.com' })
        await seedInvoices(executeQuery)
        const first = await request.get('/api/tables/80/records')
        expect(first.status()).toBe(200)
        const etag = first.headers()['etag']
        expect(etag, 'the first read must carry an ETag to revalidate').toBeTruthy()

        // WHEN: the same list is revalidated with that tag
        const revalidated = await request.get('/api/tables/80/records', {
          headers: { 'If-None-Match': etag! },
        })

        // THEN: nothing changed, so the answer is a 304 with no body at all
        expect(revalidated.status()).toBe(304)
        expect(await revalidated.body()).toHaveLength(0)

        // AND (control): a tag that does not match answers 200 with the rows.
        // This is what proves the session survived the extra header — an
        // anonymous request would answer 401 here.
        const mismatched = await request.get('/api/tables/80/records', {
          headers: { 'If-None-Match': '"not-the-current-tag"' },
        })
        expect(mismatched.status()).toBe(200)
        expect((await mismatched.json()).records).toHaveLength(3)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-059: after a record is updated, the ETag read before the update answers 200 with the new value and a new ETag, never 304',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: a member holding the tag of a list of three invoices
        await startServerWithSchema(INVOICES_APP)
        await createAuthenticatedUser({ email: 'list-059@example.com' })
        await seedInvoices(executeQuery)
        const before = await request.get('/api/tables/80/records?sort=customer:asc')
        const staleTag = before.headers()['etag']
        expect(staleTag, 'the first read must carry an ETag to replay').toBeTruthy()

        // WHEN: one invoice is corrected through the API
        const patch = await request.patch('/api/tables/80/records/1', {
          data: { fields: { amount: 1500 } },
        })
        expect(patch.ok(), `PATCH failed: ${patch.status()}`).toBeTruthy()

        // AND: the list is revalidated with the tag read before the correction
        const after = await request.get('/api/tables/80/records?sort=customer:asc', {
          headers: { 'If-None-Match': staleTag! },
        })

        // THEN: the answer is a full 200 carrying the corrected amount — a 304
        // here would leave the grid showing 1200 after the operator saved 1500
        expect(after.status()).toBe(200)
        const acme = (await after.json()).records.find(
          (r: { fields: { customer: string } }) => r.fields.customer === 'Acme Corp'
        )
        expect(acme.fields.amount).toBe(1500)

        // AND: it carries a new tag, which is the one to revalidate with next
        const freshTag = after.headers()['etag']
        expect(freshTag).toBeTruthy()
        expect(freshTag).not.toBe(staleTag)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-060: callers whose field permissions differ get different ETags, and a member replaying an admin ETag answers 200 without the restricted field, never 304',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
        executeQuery,
      }) => {
        // GIVEN: a payroll table whose salary column only an admin may read
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 81,
              name: 'payroll',
              fields: [
                { id: 1, name: 'employee', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'number' },
              ],
              permissions: {
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        })
        await executeQuery(
          "INSERT INTO payroll (employee, salary) VALUES ('Alice Martin', 92000), ('Bruno Costa', 71000)"
        )

        // AND: an admin reads the table and sees the salaries
        await createAuthenticatedAdmin({ email: 'list-060-admin@example.com' })
        const adminRead = await request.get('/api/tables/81/records')
        expect(adminRead.status()).toBe(200)
        expect((await adminRead.json()).records[0].fields).toHaveProperty('salary')
        const adminTag = adminRead.headers()['etag']
        expect(adminTag, 'the admin read must carry an ETag').toBeTruthy()

        // WHEN: a member signs in on the same browser and reads the same table
        await signOut()
        await createAuthenticatedMember({ email: 'list-060-member@example.com' })
        const memberRead = await request.get('/api/tables/81/records')

        // THEN: the member sees no salary, and the member's tag is not the admin's —
        // the tag describes the bytes this caller receives
        expect(memberRead.status()).toBe(200)
        expect((await memberRead.json()).records[0].fields).not.toHaveProperty('salary')
        const memberTag = memberRead.headers()['etag']
        expect(memberTag).toBeTruthy()
        expect(memberTag).not.toBe(adminTag)

        // WHEN: the member replays the admin's tag
        const replay = await request.get('/api/tables/81/records', {
          headers: { 'If-None-Match': adminTag! },
        })

        // THEN: a full 200 without the salary — never a 304 that would let the
        // browser hand the member the admin's stored body
        expect(replay.status()).toBe(200)
        expect((await replay.json()).records[0].fields).not.toHaveProperty('salary')

        // AND (control): the member's OWN tag does revalidate, so the refusal
        // above is about whose tag it was, not about 304 never being answered
        const own = await request.get('/api/tables/81/records', {
          headers: { 'If-None-Match': memberTag! },
        })
        expect(own.status()).toBe(304)
      }
    )
  })

  // ============================================================================
  // SQLite engine parity (Storage-engine parity)
  //
  // The list endpoint's pagination metadata path emits a dialect-aware
  // `COUNT(*)` (Postgres: `COUNT(*)::int` cast; SQLite: bare `COUNT(*)` —
  // both must produce a JSON-numeric `total`). A regression where the
  // Postgres-only `::int` cast leaks into the SQLite query builder surfaces
  // as a SQLite parse error and a 500 on every paginated list. This @spec
  // locks the SQLite branch so a future edit to
  // `src/infrastructure/database/repositories/tables/dynamic-record-repository-live.ts` that drops
  // dialect-awareness fails CI.
  // ============================================================================
  test(
    'APP-RECORDS-LIST-COUNT-SQLITE-001: paginated list returns a numeric total under SQLite',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A zero-config SQLite app with a tasks table seeded with 25
      // realistic rows. Twenty-five exceeds the default page size, so the
      // pagination envelope's `total` is the meaningful value to assert
      // (would equal records.length on a small dataset and mask a count bug).
      await startServerWithSchema(
        {
          name: 'sqlite-records-list-count',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', default: 'todo' },
                { id: 3, name: 'priority', type: 'integer', default: 3 },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser()
      // Seed 25 rows — exceeds typical default page size (~20) so the COUNT(*)
      // path is the only thing producing `pagination.total`.
      for (let i = 1; i <= 25; i++) {
        await executeQuery(`INSERT INTO tasks (title, status, priority) VALUES (?, ?, ?)`, [
          `Task ${String(i).padStart(2, '0')}`,
          i % 2 === 0 ? 'done' : 'todo',
          (i % 5) + 1,
        ])
      }

      // WHEN: The list endpoint is called with explicit pagination=true so
      // the envelope contract is exercised end-to-end.
      const response = await request.get('/api/tables/1/records?pagination=true&limit=10')

      // THEN: Returns 200 with a fully-formed pagination envelope whose total
      // is the JSON-numeric value 25 — the SQLite branch's COUNT(*) must
      // serialize as a number (not a string), matching Postgres parity.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('records')
      expect(data).toHaveProperty('pagination')
      expect(data.records).toHaveLength(10)
      expect(typeof data.pagination.total).toBe('number')
      expect(data.pagination.total).toBe(25)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (one fs_NNN table per @spec). Each test.step hits its own
  // table and uses a distinct user email (signOut() between fixture calls).
  // ============================================================================
  test(
    'API-TABLES-RECORDS-LIST-REGRESSION: developer can complete full listing, sorting, pagination and field selection workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 14 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // FS-001: 200 with records + pagination
              {
                id: 1,
                name: 'fs_001',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', default: 'active' },
                  { id: 3, name: 'priority', type: 'integer', default: 1 },
                  { id: 4, name: 'created_at', type: 'created-at' },
                ],
              },
              // FS-002: 404 for non-existent table (uses id 9999; this table is a placeholder so user can authenticate)
              {
                id: 2,
                name: 'fs_002',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-003: filtered by status
              {
                id: 3,
                name: 'fs_003',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', required: true },
                ],
              },
              // FS-004: sorted by priority desc
              {
                id: 4,
                name: 'fs_004',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'priority', type: 'integer' },
                ],
              },
              // FS-005: field selection
              {
                id: 5,
                name: 'fs_005',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'phone', type: 'phone-number' },
                  { id: 4, name: 'address', type: 'long-text' },
                ],
              },
              // FS-006: pagination with limit/offset
              {
                id: 6,
                name: 'fs_006',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-009: sort single field asc
              {
                id: 9,
                name: 'fs_009',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-010: sort single field desc
              {
                id: 10,
                name: 'fs_010',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-011: multiple sort fields
              {
                id: 11,
                name: 'fs_011',
                fields: [
                  { id: 1, name: 'department', type: 'single-line-text' },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // FS-012: 400 for invalid sort field
              {
                id: 12,
                name: 'fs_012',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-013: response fields filter
              {
                id: 13,
                name: 'fs_013',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'phone', type: 'phone-number' },
                ],
              },
              // FS-014: always includes id field
              {
                id: 14,
                name: 'fs_014',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
              },
              // FS-015: 400 for invalid field name
              {
                id: 15,
                name: 'fs_015',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // FS-016: excludes restricted fields
              {
                id: 16,
                name: 'fs_016',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'number' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // FS-043: SQL pagination — page 2 disjoint from and contiguous
              // with page 1
              {
                id: 43,
                name: 'fs_043',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              },
              // FS-044: filtered `total` under `q`, match set larger than a page
              {
                id: 44,
                name: 'fs_044',
                fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
              },
              // FS-045: groupBy covers the whole set, not the page
              {
                id: 45,
                name: 'fs_045',
                fields: [
                  { id: 1, name: 'subject', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', required: true },
                ],
              },
              // FS-046: authorship survives a `?fields=` trim. The two
              // authorship columns are DECLARED because they are not intrinsic
              // — without these declarations the columns do not exist and the
              // step below would assert against something unreachable.
              {
                id: 46,
                name: 'fs_046',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'summary', type: 'single-line-text' },
                  { id: 3, name: 'created_by', type: 'created-by' },
                  { id: 4, name: 'updated_by', type: 'updated-by' },
                ],
              },
              // FS-047: `createdAt` is accepted in `?fields=`
              {
                id: 47,
                name: 'fs_047',
                fields: [
                  { id: 1, name: 'body', type: 'single-line-text', required: true },
                  { id: 2, name: 'author', type: 'single-line-text' },
                ],
              },
              // FS-049 (and FS-048, which reuses it): a many-to-many name in
              // `?fields=` resolves to its links
              {
                id: 49,
                name: 'fs_049_articles',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'tags',
                    type: 'relationship',
                    relatedTable: 'fs_049_tags',
                    relationType: 'many-to-many',
                    reciprocalField: 'articles',
                  },
                ],
              },
              {
                id: 59,
                name: 'fs_049_tags',
                fields: [
                  { id: 1, name: 'label', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'articles',
                    type: 'relationship',
                    relatedTable: 'fs_049_articles',
                    relationType: 'many-to-many',
                    reciprocalField: 'tags',
                  },
                ],
              },
            ],
          },
          // Short rate-limit window so sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-001: returns 200 with array of records and pagination', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-001@example.com' })
        await executeQuery(`
          INSERT INTO fs_001 (name, status, priority)
          VALUES
            ('Project Alpha', 'active', 5),
            ('Project Beta', 'completed', 3),
            ('Project Gamma', 'active', 4)
        `)

        const response = await request.get('/api/tables/1/records', {})
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('records')
        expect(data).toHaveProperty('pagination')
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)
      })

      await test.step('API-TABLES-RECORDS-LIST-002: returns 404 for non-existent table', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-002@example.com' })

        const response = await request.get('/api/tables/9999/records', {})
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-LIST-003: returns filtered records by status', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-003@example.com' })
        await executeQuery(`
          INSERT INTO fs_003 (name, status)
          VALUES
            ('Task 1', 'active'),
            ('Task 2', 'active'),
            ('Task 3', 'completed'),
            ('Task 4', 'completed'),
            ('Task 5', 'completed')
        `)

        const response = await request.get('/api/tables/3/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: 'active' }],
            }),
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(2)
        expect(data.pagination.total).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-LIST-004: returns records sorted by priority descending', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-004@example.com' })
        await executeQuery(`
          INSERT INTO fs_004 (name, priority)
          VALUES
            ('Low Priority', 1),
            ('High Priority', 5),
            ('Medium Priority', 3)
        `)

        const response = await request.get('/api/tables/4/records', {
          params: { sort: 'priority:desc' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(3)
        expect(data.records[0].fields.priority).toBe(5)
        expect(data.records[1].fields.priority).toBe(3)
        expect(data.records[2].fields.priority).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-LIST-005: returns only specified fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-005@example.com' })
        await executeQuery(`
          INSERT INTO fs_005 (name, email, phone, address)
          VALUES ('John Doe', 'john@example.com', '555-0100', '123 Main St')
        `)

        const response = await request.get('/api/tables/5/records', {
          params: { fields: 'id,name,email' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0]).toHaveProperty('id')
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).toHaveProperty('email')
        expect(data.records[0].fields).not.toHaveProperty('phone')
        expect(data.records[0].fields).not.toHaveProperty('address')
      })

      await test.step('API-TABLES-RECORDS-LIST-006: returns paginated records with limit and offset', async () => {
        await signOut().catch(() => {})
        const insertValues = Array.from({ length: 100 }, (_, i) => `('Item ${i + 1}')`).join(',')
        await executeQuery(`INSERT INTO fs_006 (name) VALUES ${insertValues}`)
        await createAuthenticatedUser({ email: 'fs-006@example.com' })

        const response = await request.get('/api/tables/6/records', {
          params: { limit: '20', offset: '40' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(20)
        expect(data.pagination.total).toBe(100)
        expect(data.pagination.limit).toBe(20)
        expect(data.pagination.offset).toBe(40)
      })

      await test.step('API-TABLES-RECORDS-LIST-009: sorts by single field ascending', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-009@example.com' })
        await executeQuery(`
          INSERT INTO fs_009 (name) VALUES ('Charlie'), ('Alice'), ('Bob')
        `)

        const response = await request.get('/api/tables/9/records?sort=name:asc')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Alice')
        expect(data.records[1].fields.name).toBe('Bob')
        expect(data.records[2].fields.name).toBe('Charlie')
      })

      await test.step('API-TABLES-RECORDS-LIST-010: sorts by single field descending', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-010@example.com' })
        await executeQuery(`
          INSERT INTO fs_010 (name) VALUES ('Alice'), ('Charlie'), ('Bob')
        `)

        const response = await request.get('/api/tables/10/records?sort=name:desc')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Charlie')
        expect(data.records[2].fields.name).toBe('Alice')
      })

      await test.step('API-TABLES-RECORDS-LIST-011: supports multiple sort fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-011@example.com' })
        await executeQuery(`
          INSERT INTO fs_011 (department, name) VALUES
            ('Engineering', 'Zara'), ('Engineering', 'Alice'), ('Sales', 'Bob')
        `)

        const response = await request.get('/api/tables/11/records?sort=department:asc,name:asc')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Alice')
        expect(data.records[1].fields.name).toBe('Zara')
        expect(data.records[2].fields.name).toBe('Bob')
      })

      await test.step('API-TABLES-RECORDS-LIST-012: returns the 404 a hidden field gets for a sort on a field the table does not have', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-012@example.com' })

        // 404, never 400: a missing field must read as a hidden one (DEC-254)
        const response = await request.get('/api/tables/12/records?sort=nonexistent_field:asc')
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-LIST-013: returns only specified fields in response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-013@example.com' })
        await executeQuery(
          "INSERT INTO fs_013 (name, email, phone) VALUES ('Alice', 'alice@test.example', '555-0100')"
        )

        const response = await request.get('/api/tables/13/records?fields=name,email')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).toHaveProperty('email')
        expect(data.records[0].fields).not.toHaveProperty('phone')
      })

      await test.step('API-TABLES-RECORDS-LIST-014: always includes id field regardless of selection', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-014@example.com' })
        await executeQuery(
          "INSERT INTO fs_014 (name, email) VALUES ('Alice', 'alice@test.example')"
        )

        const response = await request.get('/api/tables/14/records?fields=name')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0]).toHaveProperty('id')
      })

      await test.step('API-TABLES-RECORDS-LIST-015: omits a field name the table does not have, as it omits a field the caller may not read', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-015@example.com' })

        // Omitted, never a 400: a missing field must read as a hidden one (DEC-254)
        const response = await request.get('/api/tables/15/records?fields=nonexistent')
        expect(response.status()).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-LIST-016: excludes fields user lacks read permission for', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-016@example.com' }) // member role by default
        await executeQuery("INSERT INTO fs_016 (name, salary) VALUES ('Alice', 90000)")

        const response = await request.get('/api/tables/16/records?fields=name,salary')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('name')
        expect(data.records[0].fields).not.toHaveProperty('salary')
      })

      // ── SQL pushdown and projection (DEC-110) ───────────────────────────
      // The four pagination and grouping criteria (-043, -044, -045, -049) and the three on the
      // `fields` selection (-046, -047, -048). They share this block because they share a code
      // path, so a change that satisfies either half at the other's expense fails here.

      await test.step('API-TABLES-RECORDS-LIST-043: limit and offset applied in SQL - page 2 is disjoint from and contiguous with page 1', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-043@example.com' })
        await executeQuery(
          `INSERT INTO fs_043 (name) VALUES ${Array.from(
            { length: 12 },
            (_unused, index) => `('Item ${String(index + 1).padStart(2, '0')}')`
          ).join(', ')}`
        )

        const namesAt = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/tables/43/records?${query}`)
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.pagination.total).toBe(12)
          return body.records.map((record: { fields: { name: string } }) => record.fields.name)
        }

        expect(await namesAt('sort=name:asc&limit=4&offset=0')).toEqual([
          'Item 01',
          'Item 02',
          'Item 03',
          'Item 04',
        ])
        expect(await namesAt('sort=name:asc&limit=4&offset=4')).toEqual([
          'Item 05',
          'Item 06',
          'Item 07',
          'Item 08',
        ])
        // AND: `offset` with no `limit` — the shape that must not compile to a
        // bare OFFSET.
        expect(await namesAt('sort=name:asc&offset=8')).toEqual([
          'Item 09',
          'Item 10',
          'Item 11',
          'Item 12',
        ])
      })

      await test.step('API-TABLES-RECORDS-LIST-044: pagination.total reports the FILTERED count under q when the match set exceeds one page', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-044@example.com' })
        await executeQuery(
          `INSERT INTO fs_044 (label) VALUES ${[
            ...Array.from(
              { length: 12 },
              (_unused, index) => `('Widget ${String(index + 1).padStart(2, '0')}')`
            ),
            ...Array.from(
              { length: 8 },
              (_unused, index) => `('Gadget ${String(index + 1).padStart(2, '0')}')`
            ),
          ].join(', ')}`
        )

        const filtered = await request.get(
          '/api/tables/44/records?q=Widget&sort=label:asc&limit=5&offset=0'
        )
        expect(filtered.status()).toBe(200)
        const filteredBody = await filtered.json()
        expect(filteredBody.records).toHaveLength(5)
        expect(filteredBody.pagination.total).toBe(12)

        // Control: the same paged read without `q` counts the whole table.
        const unfiltered = await request.get('/api/tables/44/records?sort=label:asc&limit=5')
        expect(unfiltered.status()).toBe(200)
        expect((await unfiltered.json()).pagination.total).toBe(20)
      })

      await test.step('API-TABLES-RECORDS-LIST-045: groupBy groups the WHOLE result set, not the returned page', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-045@example.com' })
        await executeQuery(
          `INSERT INTO fs_045 (subject, status) VALUES ${[
            ...Array.from({ length: 12 }, (_unused, index) => `('Open ${index + 1}', 'open')`),
            ...Array.from({ length: 8 }, (_unused, index) => `('Pending ${index + 1}', 'pending')`),
            ...Array.from({ length: 4 }, (_unused, index) => `('Closed ${index + 1}', 'closed')`),
          ].join(', ')}`
        )

        const response = await request.get(
          '/api/tables/45/records?groupBy=status&sort=subject:asc&limit=5'
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        // The page is five rows while the groups describe all twenty-four.
        expect(data.records).toHaveLength(5)
        expect(
          Object.fromEntries(
            data.groups.map((group: { name: string; count: number }) => [group.name, group.count])
          )
        ).toEqual({ open: 12, pending: 8, closed: 4 })
      })

      await test.step('API-TABLES-RECORDS-LIST-049: a many-to-many field named in fields returns its links and does not error', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-049@example.com' })

        const tagIds: string[] = []
        for (const label of ['engineering', 'releases']) {
          const created = await request.post('/api/tables/fs_049_tags/records', {
            data: { fields: { label } },
          })
          expect(created.status()).toBe(201)
          tagIds.push(String((await created.json()).id))
        }
        const article = await request.post('/api/tables/fs_049_articles/records', {
          data: { fields: { title: 'Building Sovrium', tags: tagIds } },
        })
        expect(article.status()).toBe(201)

        const response = await request.get('/api/tables/49/records?fields=tags')
        expect(response.status()).toBe(200)
        const records = (await response.json()).records
        expect(records).toHaveLength(1)
        expect([...records[0].fields.tags].map(String).sort()).toEqual([...tagIds].sort())
        expect(records[0].fields).not.toHaveProperty('title')
      })

      await test.step('API-TABLES-RECORDS-LIST-048: an unrequested many-to-many column is omitted when fields is supplied', async () => {
        // The mirror of the step above, deliberately reusing the row it just
        // created: the same article that RETURNS `tags` when it is named must
        // OMIT it when it is not. Asserting both against ONE row is what makes
        // the pair a statement about the selection rather than about two
        // unrelated fixtures — the -049 step is this one's control.
        const trimmed = await request.get('/api/tables/49/records?fields=title')
        expect(trimmed.status()).toBe(200)
        const trimmedRecords = (await trimmed.json()).records
        expect(trimmedRecords).toHaveLength(1)
        expect(trimmedRecords[0].fields).toHaveProperty('title')
        expect(trimmedRecords[0].fields).not.toHaveProperty('tags')
      })

      await test.step('API-TABLES-RECORDS-LIST-046: authorship survives a fields trim', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'fs-046@example.com' })
        const created = await request.post('/api/tables/fs_046/records', {
          data: { fields: { title: 'Quarterly plan', summary: 'draft' } },
        })
        expect(created.status()).toBe(201)
        // `updated_by` is stamped on WRITE, not on create, so the row is
        // patched before either column can be asserted.
        const patched = await request.patch(
          `/api/tables/fs_046/records/${(await created.json()).id}`,
          { data: { fields: { summary: 'final' } } }
        )
        expect(patched.status()).toBe(200)

        // Control first: without it, "authorship is missing from a trimmed
        // read" would be indistinguishable from "authorship was never written".
        const untrimmed = await request.get('/api/tables/46/records')
        expect(untrimmed.status()).toBe(200)
        const untrimmedRecord = (await untrimmed.json()).records[0]
        expect(untrimmedRecord.createdBy).toBe(user.id)
        expect(untrimmedRecord.updatedBy).toBe(user.id)

        const response = await request.get('/api/tables/46/records?fields=title')
        expect(response.status()).toBe(200)
        const record = (await response.json()).records[0]
        // Authorship lives at the ROOT of the envelope, so a selection over
        // `fields` has no business dropping it.
        expect(record.createdBy).toBe(user.id)
        expect(record.updatedBy).toBe(user.id)
        expect(record.fields).toHaveProperty('title')
        expect(record.fields).not.toHaveProperty('summary')
      })

      await test.step('API-TABLES-RECORDS-LIST-047: createdAt is accepted in fields and returns 200', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-047@example.com' })
        await executeQuery("INSERT INTO fs_047 (body, author) VALUES ('Kickoff', 'Mia')")

        const response = await request.get('/api/tables/47/records?fields=id,createdAt')
        expect(response.status()).toBe(200)
        const record = (await response.json()).records[0]
        expect(Number.isNaN(Date.parse(String(record.createdAt)))).toBe(false)
        // Naming system fields did not smuggle the user columns back in.
        expect(record.fields).not.toHaveProperty('body')
        expect(record.fields).not.toHaveProperty('author')

        // Control: an unknown name selects nothing — omitted, as a hidden field
        // is (DEC-254) — and smuggles no user column back in.
        const bogus = await request.get('/api/tables/47/records?fields=id,nonexistent')
        expect(bogus.status()).toBe(200)
        expect((await bogus.json()).records[0].fields).toEqual({})
      })

      await test.step('APP-RECORDS-LIST-COUNT-SQLITE-001: paginated list returns a numeric total under SQLite', async () => {
        // Own boot for the SQLite lane. 25 rows exceeds the requested page
        // size of 10, so `pagination.total` can only come from the COUNT(*)
        // branch — it cannot coincidentally equal `records.length`.
        // Still on Postgres here: clear its rows now, because the Postgres boot two
        // steps down reuses this database and would refuse to drop populated tables.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          {
            name: 'sqlite-list-count-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', default: 'todo' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({ email: 'sqlite-list-reader@example.com' })
        for (let i = 1; i <= 25; i++) {
          await executeQuery(`INSERT INTO tasks (title, status) VALUES (?, ?)`, [
            `Task ${String(i).padStart(2, '0')}`,
            i % 2 === 0 ? 'done' : 'todo',
          ])
        }

        const response = await request.get('/api/tables/1/records?pagination=true&limit=10')

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(10)
        expect(typeof data.pagination.total).toBe('number')
        expect(data.pagination.total).toBe(25)
      })

      await test.step('API-TABLES-RECORDS-LIST-053 / API-TABLES-RECORDS-LIST-054: an unsorted list holds one order across calls and across pages', async () => {
        // Own boot, back on the default PostgreSQL lane. Table id 70 keeps it
        // disjoint from the unioned schema above, where a reused id is read as
        // a RENAME on a later boot in the same worker.
        //
        // `databaseEngine: 'postgres'` is REQUIRED here, not decorative: the
        // step above booted SQLite, and `executeQuery` dispatches on a
        // `_databaseEngine` marker that only an EXPLICIT Postgres boot clears
        // (see `specs/fixtures.ts` → "Engine marker reset"). Omitting it leaves
        // the seed INSERT pointed at the previous step's leftover .db file,
        // which fails with `no such table: order_tasks`.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 70,
                name: 'order_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', default: 'todo' },
                ],
              },
            ],
          },
          { databaseEngine: 'postgres' }
        )
        await createAuthenticatedUser({ email: 'order-reader@example.com' })
        await executeQuery(`
          INSERT INTO order_tasks (title, status) VALUES
            ('Draft the brief', 'todo'),
            ('Book the venue', 'todo'),
            ('Confirm catering', 'todo'),
            ('Send invitations', 'todo'),
            ('Print the badges', 'todo')
        `)

        const listIds = async (query = ''): Promise<readonly string[]> => {
          const response = await request.get(`/api/tables/70/records${query}`)
          expect(response.status()).toBe(200)
          return (await response.json()).records.map((r: { id: string }) => String(r.id))
        }

        expect(await listIds()).toEqual(['1', '2', '3', '4', '5'])

        // Rewriting a row is what reorders an unsorted read: PostgreSQL writes
        // a new tuple at the end of the heap.
        expect(
          (
            await request.patch('/api/tables/70/records/3', {
              data: { fields: { status: 'in-progress' } },
            })
          ).status()
        ).toBe(200)

        expect(await listIds()).toEqual(['1', '2', '3', '4', '5'])

        const paged = [
          ...(await listIds('?limit=2&offset=0')),
          ...(await listIds('?limit=2&offset=2')),
          ...(await listIds('?limit=2&offset=4')),
        ]
        expect(paged).toEqual(['1', '2', '3', '4', '5'])
        expect(new Set(paged).size).toBe(5)
      })

      // ── Story 1: a reader gets relationship labels they may read, asked for or declared, and never one they may not

      {
        await test.step('API-TABLES-RECORDS-LIST-LABELS-REGRESSION: a reader gets relationship labels they may read, asked for or declared, and never one they may not', async () => {
          await startServerWithSchema(LABELS_APP, { freshDatabase: true })
          await executeQuery(SEED_LABELS)
        })

        await test.step('API-TABLES-RECORDS-LIST-055: a relationship label is left out for a caller who may not read the field it comes from, and kept for one who may', async () => {
          await createAuthenticatedViewer({ email: 'viewer@redaction.example' })
          const viewerRecord = (await (await request.get('/api/tables/62/records')).json())
            .records[0]
          expect(viewerRecord._display?.author).toBeUndefined()
          expect(viewerRecord._display?.editor).toBe('Mireille Baptiste')
        })

        await test.step('API-TABLES-RECORDS-LIST-056: ?labels= asks for a label the table did not declare, keeps the stored key, and drops a pair it cannot honour', async () => {
          const asked = (
            await (
              await request.get('/api/tables/62/records?labels=channel:name,channel:nom')
            ).json()
          ).records[0]
          expect(asked._display?.channel).toBe('Zoom')
          expect(String(asked.fields.channel)).toBe('30')
          const guarded = (
            await (await request.get('/api/tables/62/records?labels=reviewer:email')).json()
          ).records[0]
          expect(guarded._display?.reviewer).toBeUndefined()
        })

        await test.step('API-TABLES-RECORDS-LIST-055: an admin gets the label a viewer may not', async () => {
          await signOut()
          await createAuthenticatedAdmin({ email: 'admin@redaction.example' })
          const adminRecord = (await (await request.get('/api/tables/62/records')).json())
            .records[0]
          expect(adminRecord._display?.author).toBe('mireille@redaction.example')
        })

        await test.step('API-TABLES-RECORDS-LIST-091: a linked record in the trash gives no label, with or without includeDeleted', async () => {
          await executeQuery(
            "INSERT INTO posts (title, channel) VALUES ('Courrier des lecteurs', 31)"
          )
          await executeQuery('UPDATE channels SET deleted_at = CURRENT_TIMESTAMP WHERE id = 30')
          await signOut()
          await createAuthenticatedUser({ email: 'member@redaction.example' })
          expect((await request.get('/api/tables/61/records/30')).status()).toBe(404)
          for (const address of [
            '/api/tables/62/records?labels=channel:name',
            '/api/tables/62/records?labels=channel:name&includeDeleted=true',
          ]) {
            const response = await request.get(address)
            expect(response.status(), address).toBe(200)
            const records = (await response.json()).records as {
              readonly fields: { readonly title: string; readonly channel: unknown }
              readonly _display?: { readonly channel?: unknown }
            }[]
            const shown = (title: string) => {
              const record = records.find((candidate) => candidate.fields.title === title)
              return record?._display?.channel ?? String(record?.fields.channel)
            }
            expect(shown('Courrier des lecteurs'), address).toBe('Téléphone')
            expect(shown('Budget 2027'), address).toBe('30')
            expect(JSON.stringify(records), address).not.toContain('Zoom')
          }
        })
      }

      // ── Story 2: a caller reads a list, revalidates it for free, sees it change after an update, and never reuses another role ETag

      {
        let etag: string | undefined

        await test.step('API-TABLES-RECORDS-LIST-CONDITIONAL-REGRESSION: a caller reads a list, revalidates it for free, sees it change after an update, and never reuses another role ETag', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                ...INVOICES_APP.tables,
                {
                  id: 81,
                  name: 'payroll',
                  fields: [
                    { id: 1, name: 'employee', type: 'single-line-text' },
                    { id: 2, name: 'salary', type: 'number' },
                  ],
                  permissions: {
                    fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await seedInvoices(executeQuery)
          await executeQuery(
            "INSERT INTO payroll (employee, salary) VALUES ('Alice Martin', 92000), ('Bruno Costa', 71000)"
          )
          await createAuthenticatedUser({ email: 'list-cond-reader@example.com' })
        })

        await test.step('API-TABLES-RECORDS-LIST-057: a list carries a private, no-cache ETag that is stable across reads', async () => {
          const first = await request.get('/api/tables/80/records')
          const second = await request.get('/api/tables/80/records')
          expect(first.status()).toBe(200)
          etag = first.headers()['etag']
          expect(etag).toMatch(/^(W\/)?"[^"]+"$/)
          expect(second.headers()['etag']).toBe(etag)
          const cacheControl = first.headers()['cache-control'] ?? ''
          expect(cacheControl).toContain('private')
          expect(cacheControl).toContain('no-cache')
          expect(cacheControl).not.toContain('public')
          const vary = (first.headers()['vary'] ?? '').toLowerCase()
          expect(vary).toContain('cookie')
          expect(vary).toContain('authorization')
        })

        await test.step('API-TABLES-RECORDS-LIST-058: the current ETag answers 304 with no body, a different one 200', async () => {
          const revalidated = await request.get('/api/tables/80/records', {
            headers: { 'If-None-Match': etag! },
          })
          expect(revalidated.status()).toBe(304)
          expect(await revalidated.body()).toHaveLength(0)
          const mismatched = await request.get('/api/tables/80/records', {
            headers: { 'If-None-Match': '"not-the-current-tag"' },
          })
          expect(mismatched.status()).toBe(200)
          expect((await mismatched.json()).records).toHaveLength(3)
        })

        await test.step('API-TABLES-RECORDS-LIST-059: an update turns the old ETag into a 200 with the new value and a new tag', async () => {
          const patch = await request.patch('/api/tables/80/records/1', {
            data: { fields: { amount: 1500 } },
          })
          expect(patch.ok(), `PATCH failed: ${patch.status()}`).toBeTruthy()
          const after = await request.get('/api/tables/80/records', {
            headers: { 'If-None-Match': etag! },
          })
          expect(after.status()).toBe(200)
          const acme = (await after.json()).records.find(
            (r: { fields: { customer: string } }) => r.fields.customer === 'Acme Corp'
          )
          expect(acme.fields.amount).toBe(1500)
          expect(after.headers()['etag']).not.toBe(etag)
        })

        await test.step('API-TABLES-RECORDS-LIST-060: a member replaying an admin ETag gets 200 without the salary, never 304', async () => {
          await signOut()
          await createAuthenticatedAdmin({ email: 'list-cond-admin@example.com' })
          const adminRead = await request.get('/api/tables/81/records')
          expect((await adminRead.json()).records[0].fields).toHaveProperty('salary')
          const adminTag = adminRead.headers()['etag']
          expect(adminTag).toBeTruthy()

          await signOut()
          await createAuthenticatedMember({ email: 'list-cond-member@example.com' })
          const memberRead = await request.get('/api/tables/81/records')
          const memberTag = memberRead.headers()['etag']
          expect(memberTag).not.toBe(adminTag)

          const replay = await request.get('/api/tables/81/records', {
            headers: { 'If-None-Match': adminTag! },
          })
          expect(replay.status()).toBe(200)
          expect((await replay.json()).records[0].fields).not.toHaveProperty('salary')
          const own = await request.get('/api/tables/81/records', {
            headers: { 'If-None-Match': memberTag! },
          })
          expect(own.status()).toBe(304)
        })
      }

      // ── Story 3: a team sorts its triage board and the unassigned work always sits at the bottom, on either engine

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-TABLES-RECORDS-LIST-REGRESSION-2: a team sorts its triage board and the unassigned work always sits at the bottom, on either engine', async () => {
            await startServerWithSchema(
              { ...triageApp, tables: [...triageApp.tables, ...trainingCatalogueApp.tables] },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedAdmin()
            for (const task of TRIAGE_TASKS) {
              await request.post('/api/tables/tasks/records', { data: task })
            }
          })

          await test.step('API-TABLES-RECORDS-LIST-065: an empty value sorts last both ways', async () => {
            for (const [sort, expected] of NULLS_LAST_ORDERS) {
              expect(await sortedTitles(request, sort), sort).toEqual(expected)
            }
          })

          await test.step('API-TABLES-RECORDS-LIST-083: a text sort follows the alphabet whatever the capitals, both ways', async () => {
            for (const client of CLIENTS) {
              await request.post('/api/tables/tasks/records', { data: { title: client.name } })
            }
            const alphabetical = [
              'atelier nord',
              'Backlog grooming',
              'Brasserie Martin',
              'Invoice run',
              'La Grange Sonore',
              'LE COMPTOIR TILLEUL',
              'Office move',
              'Security review',
              'Zinc & Co',
            ]
            expect(await sortedTitles(request, 'title:asc'), dialect).toEqual(alphabetical)
            expect(await sortedTitles(request, 'title:desc'), dialect).toEqual(
              alphabetical.toReversed()
            )
          })

          await test.step('API-TABLES-RECORDS-LIST-084: a many-to-many condition by linked id answers the linked rows, with equals and with in', async () => {
            await seedTrainingCatalogue(request)
            await expectManyToManyMatchesById(request)
          })

          await test.step('API-TABLES-RECORDS-LIST-085: a many-to-many contains condition matches the linked display value', async () => {
            await expectManyToManyMatchesByDisplay(request)
          })

          await test.step('API-TABLES-RECORDS-LIST-086: a many-to-many notEquals condition leaves out the linked rows', async () => {
            await expectManyToManyNotEqualsExcludes(request)
          })

          await test.step('API-TABLES-RECORDS-LIST-118: a many-to-many notIn condition leaves out the rows linked to a listed record and keeps a row linked to nothing', async () => {
            await expectManyToManyNotInExcludes(request)
          })
        }
      }

      // ── Story 4: a member sorts the deals by the value granted to her, and a viewer by the stage granted to him

      {
        await test.step('API-TABLES-RECORDS-LIST-REGRESSION-3: a member sorts the deals by the value granted to her, and a viewer by the stage granted to him', async () => {
          await startServerWithSchema(pipelineApp, { freshDatabase: true })
          await executeQuery(PIPELINE_ROWS)
        })

        await test.step('API-TABLES-RECORDS-LIST-075: a read grant is a sort grant, for a member and a viewer', async () => {
          await createAuthenticatedMember({ email: 'paula@pipeline.example' })
          const byValue = await request.get('/api/tables/deals/records?sort=value:desc')
          expect(byValue.status()).toBe(200)
          expect(await dealNames(byValue)).toEqual([
            'Quay cameras',
            'Harbour lighting',
            'Ferry wifi',
          ])

          await createAuthenticatedViewer({ email: 'victor@pipeline.example' })
          const byStage = await request.get('/api/tables/deals/records?sort=stage:asc')
          expect(byStage.status()).toBe(200)
          expect(await dealNames(byStage)).toEqual([
            'Ferry wifi',
            'Harbour lighting',
            'Quay cameras',
          ])
        })
      }
    }
  )

  // PostgreSQL puts NULL last in an ascending sort and first in a descending
  // one; SQLite does the reverse. Left to the engine, a list would read in a different order on
  // each one. An empty value sorts last on both engines, in both directions.
  eachDialect('API-TABLES-RECORDS-LIST-NULLS-LAST', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-065: a record with no value in the sorted field comes last, ascending and descending, on both engines',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: four tasks, each with one of priority, owner or due left empty
        await startServerWithSchema(triageApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        for (const task of TRIAGE_TASKS) {
          const created = await request.post('/api/tables/tasks/records', { data: task })
          expect(created.status()).toBe(201)
        }

        // WHEN: the list is sorted by a number, a text and a date, each way
        // THEN: the task with no value in that field is always the last one
        for (const [sort, expected] of NULLS_LAST_ORDERS) {
          expect(await sortedTitles(request, sort), sort).toEqual(expected)
        }
      }
    )
  })
})

/**
 * A sales pipeline every signed-in user reads. The deal `value` (a currency)
 * is granted to members by an explicit field read grant, and the `stage` to
 * everyone; a viewer therefore reads `stage` by grant, though the built-in
 * viewer default would hide a field with that name.
 */
const pipelineApp = {
  name: 'sales-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
        { id: 3, name: 'value', type: 'currency' as const, currency: 'EUR' },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [
          { field: 'value', read: ['admin', 'member'] as readonly string[] },
          { field: 'stage', read: 'all' as const },
        ],
      },
    },
  ],
} as const

const PIPELINE_ROWS = `
  INSERT INTO deals (id, name, stage, value) VALUES
  (100, 'Harbour lighting', 'proposal', 18000),
  (101, 'Quay cameras', 'won', 42000),
  (102, 'Ferry wifi', 'lead', 7500)
`

const dealNames = async (response: Awaited<ReturnType<APIRequestContext['get']>>) =>
  ((await response.json()) as { records: Array<{ fields: { name: string } }> }).records.map(
    (record) => record.fields.name
  )

test.describe('US-RECORDS-API-FILTERING-SORTING-LISTING: sorting by a field read by grant', () => {
  test(
    'API-TABLES-RECORDS-LIST-075: a caller sorts by a field they hold a read grant on, a member by a currency and a viewer by a field the viewer default would hide',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the sales pipeline, and Paula, a member
      await startServerWithSchema(pipelineApp)
      await executeQuery(PIPELINE_ROWS)
      await createAuthenticatedMember({ email: 'paula@pipeline.example' })

      // AND (control): she reads every deal's value, and filters on it
      const listed = await request.get('/api/tables/deals/records?sort=name:asc')
      expect(listed.status()).toBe(200)
      expect(
        ((await listed.json()) as { records: Array<{ fields: Record<string, unknown> }> })
          .records[0]?.fields
      ).toEqual({ name: 'Ferry wifi', stage: 'lead', value: 7500 })
      const overTenThousand = encodeURIComponent(
        JSON.stringify({ and: [{ field: 'value', operator: 'greaterThan', value: 10_000 }] })
      )
      const filtered = await request.get(`/api/tables/deals/records?filter=${overTenThousand}`)
      expect(filtered.status()).toBe(200)

      // WHEN: she sorts the deals by value, largest first
      const byValue = await request.get('/api/tables/deals/records?sort=value:desc')

      // THEN: they come back in that order
      expect(byValue.status()).toBe(200)
      expect(await dealNames(byValue)).toEqual(['Quay cameras', 'Harbour lighting', 'Ferry wifi'])

      // WHEN: Victor, a viewer, sorts them by the stage he is granted
      await createAuthenticatedViewer({ email: 'victor@pipeline.example' })
      const listedAsViewer = await request.get('/api/tables/deals/records?sort=name:asc')
      expect(listedAsViewer.status()).toBe(200)
      const byStage = await request.get('/api/tables/deals/records?sort=stage:asc')

      // THEN: they come back in stage order
      expect(byStage.status()).toBe(200)
      expect(await dealNames(byStage)).toEqual(['Ferry wifi', 'Harbour lighting', 'Quay cameras'])
    }
  )
})

/**
 * A client directory whose names were typed the way people type them: one in
 * capitals, one in lower case, the rest in title case. Table id 57 keeps it
 * disjoint from every other app in the file.
 */
const clientDirectoryApp = {
  name: 'client-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 57,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const },
      ],
    },
  ],
} as const

const CLIENTS = [
  { name: 'LE COMPTOIR TILLEUL', city: 'Lyon' },
  { name: 'La Grange Sonore', city: 'Nantes' },
  { name: 'atelier nord', city: 'Lille' },
  { name: 'Zinc & Co', city: null },
  { name: 'Brasserie Martin', city: 'Bordeaux' },
] as const

const clientNames = async (request: APIRequestContext, sort: string): Promise<string[]> => {
  const response = await request.get(`/api/tables/clients/records?sort=${sort}`)
  expect(response.status(), sort).toBe(200)
  const { records } = (await response.json()) as { records: { fields: { name: string } }[] }
  return records.map((record) => record.fields.name)
}

// A text sort does not compare the stored bytes, which would put every capital letter before every
// lower-case one — "LE COMPTOIR TILLEUL" before "La Grange Sonore", and "atelier nord" after "Zinc
// & Co". A reader sorting a list by name expects the alphabet, whatever the capitals.
eachDialect('API-TABLES-RECORDS-LIST-CASE-INSENSITIVE-SORT', (dialect) => {
  test(
    'API-TABLES-RECORDS-LIST-083: a text sort follows the alphabet whatever the capitals, ascending and descending, on both engines',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: five clients whose names mix capitals, lower case and title case
      await startServerWithSchema(clientDirectoryApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      for (const client of CLIENTS) {
        const created = await request.post('/api/tables/clients/records', { data: client })
        expect(created.status()).toBe(201)
      }

      // WHEN: the list is sorted by name, A to Z
      // THEN: the names come back in alphabetical order, capitals ignored
      expect(await clientNames(request, 'name:asc')).toEqual([
        'atelier nord',
        'Brasserie Martin',
        'La Grange Sonore',
        'LE COMPTOIR TILLEUL',
        'Zinc & Co',
      ])

      // WHEN: the list is sorted by name, Z to A
      // THEN: the same order, reversed
      expect(await clientNames(request, 'name:desc')).toEqual([
        'Zinc & Co',
        'LE COMPTOIR TILLEUL',
        'La Grange Sonore',
        'Brasserie Martin',
        'atelier nord',
      ])

      // AND (control): a client with no city still sorts last on a text sort
      const byCity = await clientNames(request, 'city:asc')
      expect(byCity.at(-1)).toBe('Zinc & Co')
    }
  )
})

/**
 * A training catalogue: each exercise belongs to one or more formats (a native
 * many-to-many) and has one owning format (a many-to-one). Rows 1 to 3 are
 * linked to "Circuit training" (id 1), row 4 to "Mobility" (id 2). Table ids
 * 58 and 59 keep it disjoint from every other app in the file.
 *
 * A condition on the many-to-many field answers the linked rows, as the same condition on the
 * many-to-one field does.
 */
const trainingCatalogueApp = {
  name: 'training-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 58,
      name: 'formats',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'exercises',
          type: 'relationship' as const,
          relatedTable: 'exercises',
          relationType: 'many-to-many' as const,
          reciprocalField: 'formats',
          displayField: 'name',
        },
      ],
    },
    {
      id: 59,
      name: 'exercises',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'formats',
          type: 'relationship' as const,
          relatedTable: 'formats',
          relationType: 'many-to-many' as const,
          reciprocalField: 'exercises',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'owner',
          type: 'relationship' as const,
          relatedTable: 'formats',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
    },
  ],
} as const

/** Seeds the two formats and the four exercises through the API. */
const seedTrainingCatalogue = async (request: APIRequestContext): Promise<void> => {
  for (const name of ['Circuit training', 'Mobility']) {
    const created = await request.post('/api/tables/formats/records', { data: { name } })
    expect(created.status(), name).toBe(201)
  }
  const exercises = [
    { name: 'Burpees', formats: ['1'], owner: '1' },
    { name: 'Kettlebell swings', formats: ['1'], owner: '1' },
    { name: 'Box jumps', formats: ['1'], owner: '1' },
    { name: 'Hip openers', formats: ['2'], owner: '2' },
  ]
  for (const exercise of exercises) {
    const created = await request.post('/api/tables/exercises/records', { data: exercise })
    expect(created.status(), exercise.name).toBe(201)
  }
}

/** The names of the exercises one filter condition answers, sorted. */
const exercisesMatching = async (
  request: APIRequestContext,
  condition: Readonly<Record<string, unknown>>
): Promise<string[]> => {
  const filter = JSON.stringify({ and: [condition] })
  const response = await request.get(
    `/api/tables/exercises/records?filter=${encodeURIComponent(filter)}`
  )
  expect(response.status(), filter).toBe(200)
  const { records } = (await response.json()) as { records: { fields: { name: string } }[] }
  return records.map((record) => record.fields.name).toSorted()
}

const CIRCUIT_EXERCISES = ['Box jumps', 'Burpees', 'Kettlebell swings'] as const

/** API-TABLES-RECORDS-LIST-084's criterion, shared by the @spec and the regression. */
const expectManyToManyMatchesById = async (request: APIRequestContext): Promise<void> => {
  // POSITIVE CONTROL: the same condition on the many-to-one field answers
  // the three linked exercises, so the data and the filter are sound
  expect(
    await exercisesMatching(request, { field: 'owner', operator: 'equals', value: '1' })
  ).toEqual([...CIRCUIT_EXERCISES])

  // WHEN: the list is filtered on the many-to-many field by format 1's id
  // THEN: exactly the three exercises linked to it are answered
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'equals', value: '1' })
  ).toEqual([...CIRCUIT_EXERCISES])

  // WHEN: the same is asked with `in`
  // THEN: the same three rows
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'in', value: ['1'] })
  ).toEqual([...CIRCUIT_EXERCISES])
}

/** API-TABLES-RECORDS-LIST-085's criterion, shared by the @spec and the regression. */
const expectManyToManyMatchesByDisplay = async (request: APIRequestContext): Promise<void> => {
  // WHEN: the list is filtered on the many-to-many field by part of a
  // linked format's display value
  // THEN: the three exercises linked to "Circuit training" are answered
  expect(
    await exercisesMatching(request, {
      field: 'formats',
      operator: 'contains',
      value: 'Circuit',
    })
  ).toEqual([...CIRCUIT_EXERCISES])

  // AND: a text no linked format holds answers no row
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'contains', value: 'Yoga' })
  ).toEqual([])
}

/** API-TABLES-RECORDS-LIST-086's criterion, shared by the @spec and the regression. */
const expectManyToManyNotEqualsExcludes = async (request: APIRequestContext): Promise<void> => {
  // WHEN: the list is filtered on the many-to-many field with notEquals 1
  // THEN: only the exercise not linked to format 1 is answered
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'notEquals', value: '1' })
  ).toEqual(['Hip openers'])
}

/** API-TABLES-RECORDS-LIST-118's criterion, shared by the @spec and the regression. */
const expectManyToManyNotInExcludes = async (request: APIRequestContext): Promise<void> => {
  for (const exercise of [
    { name: 'Bear crawls', formats: ['1', '2'] },
    { name: 'Breathing drill', formats: [] },
  ]) {
    const created = await request.post('/api/tables/exercises/records', { data: exercise })
    expect(created.status(), exercise.name).toBe(201)
  }

  // WHEN: the list is filtered with notEquals format 1 (control)
  // THEN: neither an exercise of format 1 nor the one in both formats is
  // answered, and the exercise in no format is
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'notEquals', value: '1' })
  ).toEqual(['Breathing drill', 'Hip openers'])

  // WHEN: the same is asked with notIn
  // THEN: the same two exercises
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'notIn', value: ['1'] })
  ).toEqual(['Breathing drill', 'Hip openers'])

  // AND: notIn over both formats answers the exercise in no format alone
  expect(
    await exercisesMatching(request, { field: 'formats', operator: 'notIn', value: ['1', '2'] })
  ).toEqual(['Breathing drill'])
}

eachDialect('API-TABLES-RECORDS-LIST-MANY-TO-MANY-FILTER', (dialect) => {
  test(
    'API-TABLES-RECORDS-LIST-084: a many-to-many condition by linked record id answers the rows linked to that record, with equals and with in, on both engines',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the training catalogue, three exercises linked to format 1
      await startServerWithSchema(trainingCatalogueApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedTrainingCatalogue(request)

      // WHEN/THEN: equals and in by format 1's id answer its three exercises
      await expectManyToManyMatchesById(request)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-085: a many-to-many contains condition matches the rows linked to a record whose display value holds the text, on both engines',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the training catalogue
      await startServerWithSchema(trainingCatalogueApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedTrainingCatalogue(request)

      // WHEN/THEN: contains matches the linked format's display value
      await expectManyToManyMatchesByDisplay(request)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-086: a many-to-many notEquals condition leaves out the rows linked to that record, on both engines',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the training catalogue
      await startServerWithSchema(trainingCatalogueApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedTrainingCatalogue(request)

      // WHEN/THEN: notEquals 1 leaves out the three exercises linked to it
      await expectManyToManyNotEqualsExcludes(request)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-118: a many-to-many notIn condition leaves out the rows linked to one of the records listed, as notEquals does for one record, and both keep a row linked to nothing, on both engines',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the training catalogue, with one exercise in both formats and one
      // in none
      await startServerWithSchema(trainingCatalogueApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedTrainingCatalogue(request)

      // WHEN/THEN: notIn leaves out what notEquals does, and both keep the
      // exercise in no format
      await expectManyToManyNotInExcludes(request)
    }
  )
})
