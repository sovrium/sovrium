/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * The two engines a test runs on in turn: one test id, one fresh database per
 * engine. The file loops rather than using `eachDialect`.
 */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const

/**
 * The JSON-RPC error an MCP tool call answered, with the tool's own name
 * replaced by a placeholder, so that two calls made under different names can
 * be compared word for word. Fails the test when the call succeeded.
 */
const answerAsNamed = (response: object, toolName: string) => {
  if (!('error' in response)) {
    throw new Error(`${toolName} answered a result: ${JSON.stringify(response)}`)
  }
  const { code, message } = (response as { error: { code: number; message: string } }).error
  return { error: { code, message: message.split(toolName).join('<tool>') } }
}

/**
 * E2E Tests for Get Single Record
 *
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-GET-SINGLE-RECORD)
 *
 * The create half lives in create-record.spec.ts (US-…-CREATE-RECORD).
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE combined integration test covering every GET step
 *
 * Soft Delete Behavior (read paths):
 * - By default, soft-deleted records (deleted_at IS NOT NULL) return 404
 * - Use includeDeleted=true query param to fetch soft-deleted records
 *
 * Rollup tables gr_001..gr_010 have ids 16-25. Starting at 16 rather than 1 is inert — table lookup
 * is by declared id (`app.tables.find((t) => String(t.id) === tableId)`), never by position.
 */

/** The label ids a records-API answer lists for a project, as strings, sorted. */
const labelIdsOf = (fields: { readonly labels?: unknown } | undefined): readonly string[] =>
  (Array.isArray(fields?.labels) ? fields.labels : [])
    .map((label: unknown) =>
      String(typeof label === 'object' && label !== null && 'id' in label ? label.id : label)
    )
    .sort()

/** The key a many-to-one field holds, whether it is sent bare or as `{ id }`. */
const labelKeyOf = (fields: { readonly label?: unknown } | undefined): string | undefined => {
  const label = fields?.label
  if (label === undefined || label === null) return undefined
  return String(typeof label === 'object' && 'id' in label ? label.id : label)
}

/** Two projects: one filed under a shared label, one under a private label Theo owns. */
const seedLabelLookup = async (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
    "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
  ])

/** Four projects: a private label, two shared ones, and one with no label. */
const seedLabelPriorities = async (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO labels (id, name, owner_id, visibility, priority) VALUES (1, 'Roadmap', 'nobody', 'team', 2), (2, 'Hiring', 'nobody', 'team', 5), (3, 'Acquisition talks', 'theo', 'private', 9)",
    "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1), (3, 'Recruiting drive', 2), (4, 'Office move', NULL)",
  ])

/** The ids of the records a list answered, in order. */
const listedIds = async (response: { json: () => Promise<unknown> }) =>
  ((await response.json()) as { records: ReadonlyArray<{ id: unknown }> }).records.map((r) =>
    String(r.id)
  )

/** An aggregate of `label_priority`, sent bare or keyed by the field. */
const priorityOf = (value: unknown): number =>
  Number(
    typeof value === 'object' && value !== null
      ? (value as { readonly label_priority?: unknown }).label_priority
      : value
  )

const lookupFilter = (operator: string, value: unknown) =>
  `/api/tables/projects/records?filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field: 'label_name', operator, value }] })
  )}`

/** Three projects: one with a team note and a note private to Theo, one with a team note, one with none. */
const seedProjectNotes = async (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand'), (2, 'Website refresh'), (3, 'Office move')",
    "INSERT INTO notes (id, title, owner_id, visibility, project) VALUES (1, 'Budget review', 'nobody', 'team', 1), (2, 'Acquisition talks', 'theo', 'private', 1), (3, 'Kickoff agenda', 'nobody', 'team', 2)",
  ])

const noteFilter = (operator: string, value: unknown) =>
  `/api/tables/projects/records?filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field: 'note_titles', operator, value }] })
  )}`

/** A list of the trashed projects, filtered on their label's name. */
const trashLookupFilter = (operator: string, value: unknown) =>
  `/api/tables/projects/trash?filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field: 'label_name', operator, value }] })
  )}`

/** A list of the projects whose labels' teams contain `value`. */
const labelTeamsFilter = (value: string) =>
  `/api/tables/projects/records?filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field: 'label_teams', operator: 'contains', value }] })
  )}`

/** The rebrand filed under a label and a brief since moved to the trash; the refresh under live ones. */
const seedTrashedParents = async (
  executeQuery: ExecuteQueryFn,
  request: { delete: (url: string) => Promise<{ status: () => number }> }
) => {
  await executeQuery([
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Retired label', 'nobody', 'team')",
    "INSERT INTO briefs (id, summary) VALUES (1, 'Launch plan'), (2, 'Retired brief')",
    "INSERT INTO projects (id, title, label, brief) VALUES (1, 'Studio rebrand', 2, 2), (2, 'Website refresh', 1, 1)",
    "INSERT INTO notes (id, title, project) VALUES (1, 'Budget review', 1), (2, 'Retired note', 1)",
  ])
  for (const url of [
    '/api/tables/labels/records/2',
    '/api/tables/briefs/records/2',
    '/api/tables/notes/records/2',
  ]) {
    expect((await request.delete(url)).status(), url).toBe(204)
  }
}

/** The projects whose `field` equals `value`. */
const equalsFilter = (field: string, value: string) =>
  `/api/tables/projects/records?filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field, operator: 'equals', value }] })
  )}`

/**
 * A small CRM: a contact belongs to one company and carries any number of tags,
 * each relationship declaring the column that names its target.
 */
const linkedContactsApp = {
  name: 'linked-contacts',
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

interface LinkedContact {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
  readonly _display?: Readonly<Record<string, unknown>>
}

/** Acme (1) and Globex (2); vip (1) and partner (2); Ada at Acme, tagged both. */
const seedLinkedContacts = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}): Promise<void> => {
  const writes: readonly (readonly [string, Record<string, unknown>])[] = [
    ['companies', { name: 'Acme' }],
    ['companies', { name: 'Globex' }],
    ['tags', { label: 'vip' }],
    ['tags', { label: 'partner' }],
    ['contacts', { full_name: 'Ada Byron', company: 1, tags: [1, 2] }],
  ]
  for (const [table, data] of writes) {
    expect((await request.post(`/api/tables/${table}/records`, { data })).status()).toBe(201)
  }
}

/** The quote as one reader reads it, on its own and on the list. */
const readCrewQuote = async (request: {
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}): Promise<readonly [LinkedContact, LinkedContact | undefined]> => {
  const single = await request.get('/api/tables/quotes/records/1')
  expect(single.status()).toBe(200)
  const record = (await single.json()) as LinkedContact
  const list = (await (await request.get('/api/tables/quotes/records')).json()) as {
    records: LinkedContact[]
  }
  return [record, list.records.find((entry) => entry.fields.reference === 'DV-2026-0142')]
}

/** Neither link names a linked record — no ids, no labels — on either read. */
const expectNoLinks = (reads: readonly (LinkedContact | undefined)[]): void => {
  for (const quote of reads) {
    expect(quote?.fields.reference).toBe('DV-2026-0142')
    expect(quote?.fields).not.toHaveProperty('site_visits')
    expect(quote?.fields).not.toHaveProperty('suppliers')
    expect(quote?._display ?? {}).not.toHaveProperty('site_visits')
    expect(quote?._display ?? {}).not.toHaveProperty('suppliers')
    expect(JSON.stringify(quote)).not.toContain('Kitchen survey')
    expect(JSON.stringify(quote)).not.toContain('Scierie du Hainaut')
  }
}

test.describe('US-RECORDS-API-CRUD-OPERATIONS-GET-SINGLE-RECORD: Get Single Record', () => {
  test.describe('Get record by ID', () => {
    // ============================================================================
    // @spec tests (one per spec) - EXHAUSTIVE coverage
    // ============================================================================

    test(
      'API-TABLES-RECORDS-GET-001: should return 200 with complete record data',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with record ID=1
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'phone', type: 'phone-number' },
                { id: 4, name: 'created_at', type: 'created-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO users (email, name, phone)
          VALUES ('john.doe@example.com', 'John Doe', '555-0100')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests record by ID
        const response = await request.get('/api/tables/1/records/1', {})

        // THEN: Returns 200 with complete record data
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.id).toBe('1')
        expect(data.fields.email).toBe('john.doe@example.com')
        expect(data.fields.name).toBe('John Doe')
        expect(data.fields.phone).toBe('555-0100')
        expect(data).toHaveProperty('createdAt')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-002: should return 404 Not Found',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' exists but record ID=9999 does not
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
        })

        await createAuthenticatedUser()

        // WHEN: User requests non-existent record
        const response = await request.get('/api/tables/2/records/9999', {})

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
      'API-TABLES-RECORDS-GET-003: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: An unauthenticated user with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO employees (id, name, email)
          VALUES (1, 'Alice Cooper', 'alice@example.com')
        `)

        // WHEN: User attempts to fetch a record without auth token
        const response = await request.get('/api/tables/3/records/1')

        // THEN: Returns 401 Unauthorized error
        expect(response.status()).toBe(401)
      }
    )

    test(
      'API-TABLES-RECORDS-GET-004: should return 404 Not Found',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: User without read permission
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'confidential',
              fields: [{ id: 1, name: 'data', type: 'long-text' }],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO confidential (id, data)
          VALUES (1, 'Secret Information')
        `)

        // Create authenticated user and set role to viewer manually
        const viewer = await createAuthenticatedUser()

        // Set viewer role manually (admin plugin not enabled in this test)
        await executeQuery(`
          UPDATE auth.user
          SET role = 'viewer'
          WHERE email = '${viewer.user.email}'
        `)

        // WHEN: User without permission attempts to fetch a single record
        const response = await request.get('/api/tables/4/records/1', {})

        // THEN: Returns 404 Not Found — a single-record read denial is
        // reported as 404 (not 403) for enumeration safety: a denied fetch
        // must not confirm that the record exists.
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-005: should return all fields for admin',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Admin user with full field access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO employees (id, name, email, salary)
          VALUES (1, 'John Doe', 'john@example.com', 75000)
        `)

        // Create authenticated user and set role to admin manually
        const admin = await createAuthenticatedUser()
        await executeQuery(`
          UPDATE auth.user
          SET role = 'admin'
          WHERE email = '${admin.user.email}'
        `)

        // WHEN: Admin requests record
        const response = await request.get('/api/tables/6/records/1', {})

        // THEN: Returns all fields including salary
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).toHaveProperty('email')
        expect(data.fields).toHaveProperty('salary')
        expect(data.fields.salary).toBe(75_000)
      }
    )

    test(
      'API-TABLES-RECORDS-GET-006: should exclude salary field for member',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Member user without salary field read permission
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              permissions: {
                read: 'authenticated',
                fields: [
                  {
                    field: 'salary',
                    read: ['admin'],
                  },
                ],
              },
            },
          ],
        })
        await executeQuery(`
          INSERT INTO employees (id, name, email, salary)
          VALUES (1, 'Jane Smith', 'jane@example.com', 85000)
        `)

        // Create authenticated member (limited salary access)
        await createAuthenticatedMember()

        // WHEN: Member requests record
        const response = await request.get('/api/tables/7/records/1', {})

        // THEN: Returns record without salary field
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).toHaveProperty('email')
        expect(data.fields).not.toHaveProperty('salary')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-007: should return minimal fields for viewer',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Viewer with limited field access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'phone', type: 'phone-number' },
                { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              permissions: {
                read: ['admin', 'member', 'viewer'],
                fields: [
                  {
                    field: 'email',
                    read: ['admin', 'member'],
                  },
                  {
                    field: 'phone',
                    read: ['admin', 'member'],
                  },
                  {
                    field: 'salary',
                    read: ['admin'],
                  },
                ],
              },
            },
          ],
        })
        await executeQuery(`
          INSERT INTO employees (id, name, email, phone, salary)
          VALUES (1, 'Bob Wilson', 'bob@example.com', '555-0200', 95000)
        `)

        // Create authenticated viewer (minimal field access)
        const viewer = await createAuthenticatedUser()

        // Set viewer role manually
        await executeQuery(`
          UPDATE auth.user
          SET role = 'viewer'
          WHERE email = '${viewer.user.email}'
        `)

        // WHEN: Viewer requests record
        const response = await request.get('/api/tables/8/records/1', {})

        // THEN: Returns only permitted fields
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).not.toHaveProperty('email')
        expect(data.fields).not.toHaveProperty('phone')
        expect(data.fields).not.toHaveProperty('salary')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-008: should include readonly fields in response',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with readonly system fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 10,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_at', type: 'created-at' },
                { id: 3, name: 'updated_at', type: 'updated-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (id, title)
          VALUES (1, 'Important Task')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests record
        const response = await request.get('/api/tables/10/records/1', {})

        // THEN: Returns readonly fields in response (can read but not write)
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('title')
        expect(data.fields).toHaveProperty('created_at')
        expect(data.fields).toHaveProperty('updated_at')
      }
    )

    // ============================================================================
    // Soft Delete Tests
    // ============================================================================

    test(
      'API-TABLES-RECORDS-GET-009: should return 404 for soft-deleted record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with a soft-deleted record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 11,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests a soft-deleted record without includeDeleted param
        const response = await request.get('/api/tables/11/records/1', {})

        // THEN: Returns 404 Not Found (soft-deleted records are hidden by default)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-010: should return soft-deleted record with includeDeleted=true',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with a soft-deleted record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 12,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (id, title, status, deleted_at)
          VALUES (1, 'Deleted Task', 'completed', NOW())
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests a soft-deleted record with includeDeleted=true
        const response = await request.get('/api/tables/12/records/1', {
          params: {
            includeDeleted: 'true',
          },
        })

        // THEN: Returns 200 with the soft-deleted record
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toBeDefined()
        expect(data.id).toBe('1')
        expect(data.fields.title).toBe('Deleted Task')
        expect(data.fields.status).toBe('completed')
        // THEN: deleted_at field is populated
        expect(data.fields.deleted_at).toBeTruthy()
      }
    )

    // ============================================================================
    // SQLite-engine parity probe (@spec)
    // The existing CRUD @spec tests above all boot the default Postgres engine.
    // SQLite is the zero-config default DB (no DATABASE_URL). This probe drives the full create +
    // read round-trip through the HTTP record API on a SQLite-backed app and asserts the known
    // value-serialization divergences that silently break on SQLite: numeric fields must come back
    // as JS numbers (not strings), boolean/checkbox fields as true/false (SQLite stores INTEGER
    // 0/1), and text round-trips exactly. A regression where the SQLite branch leaks string-form
    // numerics or 0/1 booleans fails CI here.
    // ============================================================================
    test(
      'APP-RECORDS-CRUD-SQLITE-001: create + read round-trip serializes numeric/boolean/text correctly under SQLite',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A zero-config SQLite app with a products table mixing the three
        // serialization-sensitive field classes — number, checkbox (BOOLEAN),
        // and text — so the create+read path exercises every divergent type.
        await startServerWithSchema(
          {
            name: 'sqlite-records-crud-create-read',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'price', type: 'number' },
                  { id: 3, name: 'in_stock', type: 'checkbox' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser()

        await test.step('create returns 201 with an id and natively-typed fields', async () => {
          // WHEN: A record is created through the HTTP record API with a
          // non-round numeric value and an explicit boolean true.
          const createResponse = await request.post('/api/tables/1/records', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              fields: {
                name: 'Wireless Mouse',
                price: 29.99,
                in_stock: true,
              },
            },
          })

          // THEN: Create succeeds with an id and the response fields carry the
          // correct JS types — number for price, boolean for in_stock — NOT the
          // SQLite-native string/0-1 forms.
          expect(createResponse.status()).toBe(201)
          const created = await createResponse.json()
          expect(created).toHaveProperty('id')
          expect(created.fields.name).toBe('Wireless Mouse')
          expect(typeof created.fields.price).toBe('number')
          expect(created.fields.price).toBe(29.99)
          expect(typeof created.fields.in_stock).toBe('boolean')
          expect(created.fields.in_stock).toBe(true)
        })

        await test.step('get-by-id returns the same natively-typed values', async () => {
          // WHEN: The just-created record is read back by id.
          const getResponse = await request.get('/api/tables/1/records/1')

          // THEN: The read path matches the create path exactly — locking the
          // SQLite read serialization (decimal-as-string and 0/1-as-boolean are
          // the regressions this asserts against).
          expect(getResponse.status()).toBe(200)
          const fetched = await getResponse.json()
          expect(fetched.id).toBe('1')
          expect(fetched.fields.name).toBe('Wireless Mouse')
          expect(typeof fetched.fields.price).toBe('number')
          expect(fetched.fields.price).toBe(29.99)
          expect(typeof fetched.fields.in_stock).toBe('boolean')
          expect(fetched.fields.in_stock).toBe(true)
        })

        await test.step('a second record with boolean false round-trips correctly', async () => {
          // WHEN: A second record is created with in_stock=false so the
          // false/0 boundary is observable (true alone would mask a coercion
          // that always returns truthy).
          const createFalse = await request.post('/api/tables/1/records', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              fields: {
                name: 'Discontinued Keyboard',
                price: 0,
                in_stock: false,
              },
            },
          })
          expect(createFalse.status()).toBe(201)
          const createdFalse = await createFalse.json()

          // THEN: false serializes as the boolean false (not 0), and zero
          // serializes as the number 0 (not "0").
          expect(typeof createdFalse.fields.in_stock).toBe('boolean')
          expect(createdFalse.fields.in_stock).toBe(false)
          expect(typeof createdFalse.fields.price).toBe('number')
          expect(createdFalse.fields.price).toBe(0)

          // AND: reading it back preserves the false/0 serialization.
          const getFalse = await request.get(`/api/tables/1/records/${createdFalse.id}`)
          expect(getFalse.status()).toBe(200)
          const fetchedFalse = await getFalse.json()
          expect(fetchedFalse.fields.in_stock).toBe(false)
          expect(fetchedFalse.fields.price).toBe(0)
        })
      }
    )
  })

  // ============================================================================
  // Conditional reads: ETag and 304 (GET-011, GET-012)
  //
  // A single-record read carries the same validators as a list: an ETag over
  // the bytes this caller receives, and a 304 with no body when it still
  // matches. GET-012 pins the ORDER: permission checks run before the tag is
  // compared, so a replayed tag cannot turn a 404 into a 304 — a 304 would
  // confirm to a caller who may not read the record that it exists and has not
  // changed.
  //
  // Table ids 40/41 are disjoint from every other app in this file.
  // ============================================================================
  test.describe('Conditional reads', () => {
    test(
      'API-TABLES-RECORDS-GET-011: a record read with its current ETag in If-None-Match answers 304 with an empty body, while a different ETag answers 200 with the record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a member who has read one supplier record once
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 40,
              name: 'suppliers',
              fields: [
                { id: 1, name: 'company', type: 'single-line-text', required: true },
                { id: 2, name: 'city', type: 'single-line-text' },
              ],
            },
          ],
        })
        await executeQuery(
          "INSERT INTO suppliers (company, city) VALUES ('Northwind Traders', 'Lyon')"
        )
        await createAuthenticatedUser({ email: 'get-011@example.com' })
        const first = await request.get('/api/tables/40/records/1')
        expect(first.status()).toBe(200)
        const etag = first.headers()['etag']
        expect(etag, 'the record read must carry an ETag').toMatch(/^(W\/)?"[^"]+"$/)
        expect(first.headers()['cache-control'] ?? '').toContain('private')

        // WHEN: the same record is revalidated with that tag
        const revalidated = await request.get('/api/tables/40/records/1', {
          headers: { 'If-None-Match': etag! },
        })

        // THEN: 304 with no body
        expect(revalidated.status()).toBe(304)
        expect(await revalidated.body()).toHaveLength(0)

        // AND (control): a tag that does not match answers 200 with the record,
        // proving the session survived the extra header (anonymous is a 401)
        const mismatched = await request.get('/api/tables/40/records/1', {
          headers: { 'If-None-Match': '"not-the-current-tag"' },
        })
        expect(mismatched.status()).toBe(200)
        expect((await mismatched.json()).fields.company).toBe('Northwind Traders')
      }
    )

    test(
      'API-TABLES-RECORDS-GET-012: a caller without read permission replaying another caller valid ETag answers 404, never 304',
      { tag: ['@spec', '@domain:records'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signOut,
      }) => {
        // GIVEN: a contracts table only admins and members may read
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 41,
              name: 'contracts',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'value', type: 'number' },
              ],
              permissions: { read: ['admin', 'member'] },
            },
          ],
        })
        await executeQuery(
          "INSERT INTO contracts (title, value) VALUES ('Maintenance agreement 2026', 48000)"
        )

        // AND: a member reads the contract and keeps its tag
        await createAuthenticatedMember({ email: 'get-012-member@example.com' })
        const memberRead = await request.get('/api/tables/41/records/1')
        expect(memberRead.status()).toBe(200)
        const memberTag = memberRead.headers()['etag']
        expect(memberTag, 'the member read must carry an ETag').toBeTruthy()

        // AND (control): that tag does revalidate for the member, so what follows
        // is about who sends it, not about a 304 that never happens
        const own = await request.get('/api/tables/41/records/1', {
          headers: { 'If-None-Match': memberTag! },
        })
        expect(own.status()).toBe(304)

        // WHEN: a viewer, who may not read the table, replays the member's tag
        await signOut()
        await createAuthenticatedViewer({ email: 'get-012-viewer@example.com' })
        const replay = await request.get('/api/tables/41/records/1', {
          headers: { 'If-None-Match': memberTag! },
        })

        // THEN: the same 404 as any denied read — not a 304 that confirms the
        // record exists and is unchanged
        expect(replay.status()).toBe(404)
        const body = await replay.json()
        expect(body.code).toBe('NOT_FOUND')
      }
    )
  })

  // ============================================================================
  // @regression tests - split at story seams (each split names its reason above it)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned tables[] schema (10
  // distinct gr_NNN tables, one per @spec). Each test.step hits its own table via /api/tables/N/...
  // and uses a distinct user email (signOut() between fixture calls). @spec tests cover the
  // identical scenarios with their own per-test server.
  // ============================================================================
  test(
    'API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION: developer can complete full get single record workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(120_000)

      await test.step('Setup: boot server with unioned tables schema covering all 10 read scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // ───────── Get Record by ID (GET) steps 1-10 (ids 16-25) ─────────
              // GR-001: 200 with complete record data
              {
                id: 16,
                name: 'gr_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'phone', type: 'phone-number' },
                  { id: 4, name: 'created_at', type: 'created-at' },
                ],
              },
              // GR-002: 404 for non-existent record
              {
                id: 17,
                name: 'gr_002',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              },
              // GR-003: 401 unauthenticated
              {
                id: 18,
                name: 'gr_003',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                ],
              },
              // GR-004: 403 viewer denied
              {
                id: 19,
                name: 'gr_004',
                fields: [{ id: 1, name: 'data', type: 'long-text' }],
              },
              // GR-005: admin sees all fields
              {
                id: 20,
                name: 'gr_005',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // GR-006: member excluded from salary
              {
                id: 21,
                name: 'gr_006',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  read: 'authenticated',
                  fields: [{ field: 'salary', read: ['admin'] }],
                },
              },
              // GR-007: viewer minimal fields
              {
                id: 22,
                name: 'gr_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'phone', type: 'phone-number' },
                  { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  read: ['admin', 'member', 'viewer'],
                  fields: [
                    { field: 'email', read: ['admin', 'member'] },
                    { field: 'phone', read: ['admin', 'member'] },
                    { field: 'salary', read: ['admin'] },
                  ],
                },
              },
              // GR-008: include readonly fields in response
              {
                id: 23,
                name: 'gr_008',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'created-at' },
                  { id: 3, name: 'updated_at', type: 'updated-at' },
                ],
              },
              // GR-009: 404 for soft-deleted without includeDeleted
              {
                id: 24,
                name: 'gr_009',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // GR-010: returns soft-deleted record with includeDeleted=true
              {
                id: 25,
                name: 'gr_010',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
            ],
          },
          // Short rate-limit window so 10 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-GET-001: return 200 with complete record data', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_001 (email, name, phone)
          VALUES ('john.doe@example.com', 'John Doe', '555-0100')
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-gr001@example.com' })

        const response = await request.get('/api/tables/16/records/1', {})

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.id).toBe('1')
        expect(data.fields.email).toBe('john.doe@example.com')
        expect(data.fields.name).toBe('John Doe')
        expect(data.fields.phone).toBe('555-0100')
        expect(data).toHaveProperty('createdAt')
      })

      await test.step('API-TABLES-RECORDS-GET-002: return 404 Not Found for non-existent record', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-gr002@example.com' })

        const response = await request.get('/api/tables/17/records/9999', {})

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-GET-003: return 401 Unauthorized without auth token', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_003 (id, name, email)
          VALUES (1, 'Alice Cooper', 'alice@example.com')
        `)

        const response = await request.get('/api/tables/18/records/1')

        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-GET-004: return 404 Not Found for viewer reading restricted table', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_004 (id, data)
          VALUES (1, 'Secret Information')
        `)
        const viewer = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-gr004@example.com',
        })
        await executeQuery(`
          UPDATE auth.user
          SET role = 'viewer'
          WHERE email = '${viewer.user.email}'
        `)

        const response = await request.get('/api/tables/19/records/1', {})

        // A single-record read denial is reported as 404 (not 403) for
        // enumeration safety: a denied fetch must not confirm the record exists.
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-GET-005: return all fields for admin', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_005 (id, name, email, salary)
          VALUES (1, 'John Doe', 'john@example.com', 75000)
        `)
        const admin = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-gr005@example.com',
        })
        await executeQuery(`
          UPDATE auth.user
          SET role = 'admin'
          WHERE email = '${admin.user.email}'
        `)

        const response = await request.get('/api/tables/20/records/1', {})

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).toHaveProperty('email')
        expect(data.fields).toHaveProperty('salary')
        expect(data.fields.salary).toBe(75_000)
      })

      await test.step('API-TABLES-RECORDS-GET-006: exclude salary field for member', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_006 (id, name, email, salary)
          VALUES (1, 'Jane Smith', 'jane@example.com', 85000)
        `)
        await createAuthenticatedMember({ email: 'member-gr006@example.com' })

        const response = await request.get('/api/tables/21/records/1', {})

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).toHaveProperty('email')
        expect(data.fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-GET-007: return minimal fields for viewer', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_007 (id, name, email, phone, salary)
          VALUES (1, 'Bob Wilson', 'bob@example.com', '555-0200', 95000)
        `)
        const viewer = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-gr007@example.com',
        })
        await executeQuery(`
          UPDATE auth.user
          SET role = 'viewer'
          WHERE email = '${viewer.user.email}'
        `)

        const response = await request.get('/api/tables/22/records/1', {})

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).not.toHaveProperty('email')
        expect(data.fields).not.toHaveProperty('phone')
        expect(data.fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-GET-008: include readonly fields in response', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_008 (id, title)
          VALUES (1, 'Important Task')
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-gr008@example.com' })

        const response = await request.get('/api/tables/23/records/1', {})

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('title')
        expect(data.fields).toHaveProperty('created_at')
        expect(data.fields).toHaveProperty('updated_at')
      })

      await test.step('API-TABLES-RECORDS-GET-009: return 404 for soft-deleted record without includeDeleted', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_009 (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-gr009@example.com' })

        const response = await request.get('/api/tables/24/records/1', {})

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-GET-010: return soft-deleted record with includeDeleted=true', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO gr_010 (id, title, status, deleted_at)
          VALUES (1, 'Deleted Task', 'completed', NOW())
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-gr010@example.com' })

        const response = await request.get('/api/tables/25/records/1', {
          params: { includeDeleted: 'true' },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toBeDefined()
        expect(data.id).toBe('1')
        expect(data.fields.title).toBe('Deleted Task')
        expect(data.fields.status).toBe('completed')
        expect(data.fields.deleted_at).toBeTruthy()
      })

      await test.step('APP-RECORDS-CRUD-SQLITE-001: create + read round-trips native JS types under SQLite', async () => {
        // Own boot: the SQLite lane needs `{ databaseEngine: 'sqlite' }`, so it
        // re-boots here rather than sharing the Postgres server above. What it guards are
        // SQLite-specific serialization defects — a decimal read back as a string, a boolean read
        // back as 0/1.
        await startServerWithSchema(
          {
            name: 'sqlite-get-single-record-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'price', type: 'number' },
                  { id: 3, name: 'in_stock', type: 'checkbox' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({ email: 'sqlite-crud-reader@example.com' })

        const created = await request.post('/api/tables/1/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Wireless Mouse', price: 29.99, in_stock: true } },
        })
        expect(created.status()).toBe(201)

        const fetched = await request.get('/api/tables/1/records/1')
        expect(fetched.status()).toBe(200)
        const body = await fetched.json()
        expect(body.id).toBe('1')
        expect(body.fields.name).toBe('Wireless Mouse')
        expect(typeof body.fields.price).toBe('number')
        expect(body.fields.price).toBe(29.99)
        expect(typeof body.fields.in_stock).toBe('boolean')
        expect(body.fields.in_stock).toBe(true)
      })

      // ── Story 1: a reader revalidates a record with its ETag, and a reader who may not see it gets 404 whatever tag it sends

      {
        let memberTag: string | undefined

        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-2: a reader revalidates a record with its ETag, and a reader who may not see it gets 404 whatever tag it sends', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 41,
                  name: 'contracts',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    { id: 2, name: 'value', type: 'number' },
                  ],
                  permissions: { read: ['admin', 'member'] },
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO contracts (title, value) VALUES ('Maintenance agreement 2026', 48000)"
          )
          await createAuthenticatedMember({ email: 'get-reg2-member@example.com' })
        })

        await test.step('API-TABLES-RECORDS-GET-011: the current ETag answers 304 with no body, a different one 200', async () => {
          const first = await request.get('/api/tables/41/records/1')
          expect(first.status()).toBe(200)
          memberTag = first.headers()['etag']
          expect(memberTag).toMatch(/^(W\/)?"[^"]+"$/)
          const revalidated = await request.get('/api/tables/41/records/1', {
            headers: { 'If-None-Match': memberTag! },
          })
          expect(revalidated.status()).toBe(304)
          expect(await revalidated.body()).toHaveLength(0)
          const mismatched = await request.get('/api/tables/41/records/1', {
            headers: { 'If-None-Match': '"not-the-current-tag"' },
          })
          expect(mismatched.status()).toBe(200)
          expect((await mismatched.json()).fields.title).toBe('Maintenance agreement 2026')
        })

        await test.step('API-TABLES-RECORDS-GET-012: a viewer replaying the member ETag gets 404, never 304', async () => {
          await signOut()
          await createAuthenticatedViewer({ email: 'get-reg2-viewer@example.com' })
          const replay = await request.get('/api/tables/41/records/1', {
            headers: { 'If-None-Match': memberTag! },
          })
          expect(replay.status()).toBe(404)
          expect((await replay.json()).code).toBe('NOT_FOUND')
        })
      }

      // ── Story 2: a reader sees only the linked records they may read

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-3: a reader sees only the linked records they may read', async () => {
          await startServerWithSchema(labelledProjectsApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
          ])
          const linked = await request.patch('/api/tables/projects/records/1', {
            data: { fields: { labels: [1, 2, 3] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-013: a many-to-many field lists only the linked records the reader may read, on the record and on the list', async () => {
          const single = await (await request.get('/api/tables/projects/records/1')).json()
          expect(labelIdsOf(single.fields)).toEqual(['1', '2'])
          expect(JSON.stringify(single)).not.toContain('Acquisition talks')
          const list = (await (await request.get('/api/tables/projects/records')).json()) as {
            records: ReadonlyArray<{ id: unknown; fields?: { labels?: unknown } }>
          }
          const project = list.records.find((record) => String(record.id) === '1')
          expect(labelIdsOf(project?.fields)).toEqual(['1', '2'])
        })
      }

      // ── Story 3: a reader never learns the name of a linked record they may not read

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-4: a reader never learns the name of a linked record they may not read', async () => {
          await startServerWithSchema(primaryLabelApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-014: a many-to-one link to a record the reader may not read keeps its key but never names it, on the record and on the list', async () => {
          const shared = await (await request.get('/api/tables/projects/records/2')).json()
          expect(JSON.stringify(shared)).toContain('Roadmap')
          const hidden = await (await request.get('/api/tables/projects/records/1')).json()
          expect(labelKeyOf(hidden.fields)).toBe('3')
          expect(JSON.stringify(hidden)).not.toContain('Acquisition talks')
          const list = await (await request.get('/api/tables/projects/records')).text()
          expect(list).not.toContain('Acquisition talks')
        })
      }

      // ── Story 4: a reader never reads a linked record they may not read through a lookup

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-5: a reader never reads a linked record they may not read through a lookup', async () => {
          await startServerWithSchema(labelLookupApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelLookup(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-015: a lookup through a link to a record the reader may not read is left out of the record, while the key stays', async () => {
          const shared = await (await request.get('/api/tables/projects/records/2')).json()
          expect(shared.fields.label_name).toBe('Roadmap')
          const hidden = await (await request.get('/api/tables/projects/records/1')).json()
          expect(labelKeyOf(hidden.fields)).toBe('3')
          expect(hidden.fields).not.toHaveProperty('label_name')
        })

        await test.step('API-TABLES-RECORDS-GET-016: a list leaves out the lookup of every linked record its reader may not read, and keeps the others', async () => {
          const list = await request.get('/api/tables/projects/records')
          const text = await list.text()
          expect(text).toContain('Roadmap')
          expect(text).not.toContain('Acquisition talks')
        })
      }

      // ── Story 5: a hidden linked record reaches its reader through a lookup by no road

      {
        const leaks = async (url: string) => {
          const response = await request.get(url)
          expect(response.status()).toBe(200)
          return (await response.text()).includes('Acquisition talks')
        }

        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-6: a hidden linked record reaches its reader through a lookup by no road', async () => {
          await startServerWithSchema(labelLookupApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelLookup(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-017: a field selection that names a lookup without its link still leaves out the lookup of a record the reader may not read', async () => {
          const shared = await request.get('/api/tables/projects/records/2?fields=label_name')
          expect((await shared.json()).fields.label_name).toBe('Roadmap')
          expect(await leaks('/api/tables/projects/records/1?fields=label_name')).toBe(false)
          expect(await leaks('/api/tables/projects/records/1?fields=title,label_name')).toBe(false)
          expect(await leaks('/api/tables/projects/records?fields=label_name')).toBe(false)
        })

        await test.step('API-TABLES-RECORDS-GET-021: grouping a list by a lookup never names a linked record its reader may not read', async () => {
          expect(await leaks('/api/tables/projects/records?groupBy=label_name')).toBe(false)
        })

        await test.step('API-TABLES-RECORDS-GET-019: the trash leaves out the lookup of a linked record its reader may not read', async () => {
          await executeQuery('UPDATE projects SET deleted_at = NOW() WHERE id IN (1, 2)')
          const trash = await request.get('/api/tables/projects/trash')
          expect(await trash.text()).toContain('Roadmap')
          expect(await leaks('/api/tables/projects/trash')).toBe(false)
        })
      }

      // ── Story 6: a reader who may not read a link never reads a hidden record through its lookup

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-7: a reader who may not read a link never reads a hidden record through its lookup', async () => {
          await startServerWithSchema(relationshipHiddenApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelLookup(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-018: a reader who may not read the link itself still never reads the lookup of a record they may not read through it', async () => {
          const shared = await (await request.get('/api/tables/projects/records/2')).json()
          expect(shared.fields.label_name).toBe('Roadmap')
          const hidden = await (await request.get('/api/tables/projects/records/1')).json()
          expect(hidden.fields).not.toHaveProperty('label_name')
          expect(await (await request.get('/api/tables/projects/records')).text()).not.toContain(
            'Acquisition talks'
          )
        })
      }
      // ── Story 7: an export keeps a lookup column whose first row is hidden from its reader

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-8: an export keeps a lookup column whose first row is hidden from its reader', async () => {
          await startServerWithSchema(labelLookupApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelLookup(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-020: an export keeps the lookup column and the value of every linked record its reader may read, and leaves out the others', async () => {
          const csv = await request.get('/api/tables/projects/export?fields=title,label_name')
          expect(await csv.text()).toContain('Roadmap')
          expect(
            await (await request.get('/api/tables/projects/export?fields=title,label_name')).text()
          ).not.toContain('Acquisition talks')
        })
      }

      // ── Story 8: a hidden linked record neither shows through a many-to-many lookup nor steers a filter, a sort or an aggregate

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-9: a hidden linked record neither shows through a many-to-many lookup nor steers a filter, a sort or an aggregate', async () => {
          // One app carries both links, so every step reads the same database:
          // the label as a many-to-one (with its name and priority lookups) and
          // the labels as a many-to-many (with the names of all of them).
          const bothLinksApp = {
            ...labelPriorityApp,
            tables: labelPriorityApp.tables.map((table) =>
              table.name === 'projects'
                ? {
                    ...table,
                    fields: [
                      ...table.fields,
                      {
                        id: 5,
                        name: 'labels',
                        type: 'relationship' as const,
                        relatedTable: 'labels',
                        relationType: 'many-to-many' as const,
                        displayField: 'name',
                        reciprocalField: 'projects',
                        allowMultiple: true,
                      },
                      {
                        id: 6,
                        name: 'label_names',
                        type: 'lookup' as const,
                        relationshipField: 'labels',
                        relatedField: 'name',
                      },
                    ],
                  }
                : table
            ),
          }
          await startServerWithSchema(bothLinksApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelPriorities(executeQuery)
        })

        await test.step('API-TABLES-RECORDS-GET-022: a lookup through a many-to-many link carries only the values of the linked records its reader may read, on the record, on the list and in a grouping', async () => {
          const linked = await request.patch('/api/tables/projects/records/2', {
            data: { fields: { labels: [1, 3] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
          const body = await (await request.get('/api/tables/projects/records/2')).json()
          expect(String(body.fields.label_names)).toContain('Roadmap')
          expect(JSON.stringify(body)).not.toContain('Acquisition talks')
        })

        await test.step('API-TABLES-RECORDS-GET-023: a filter on a lookup treats the value of a linked record its reader may not read as empty', async () => {
          expect(await listedIds(await request.get(lookupFilter('equals', 'Roadmap')))).toEqual([
            '2',
          ])
          expect(
            await listedIds(await request.get(lookupFilter('contains', 'Acquisition')))
          ).toEqual([])
        })

        await test.step('API-TABLES-RECORDS-GET-024: a sort on a lookup places a record whose linked record its reader may not read among the empty values', async () => {
          const order = await listedIds(
            await request.get('/api/tables/projects/records?sort=label_name:asc&fields=title')
          )
          expect(order.indexOf('3')).toBeLessThan(order.indexOf('2'))
          expect(Math.abs(order.indexOf('1') - order.indexOf('4'))).toBe(1)
        })

        await test.step('API-TABLES-RECORDS-GET-025: an aggregate over a lookup counts nothing from a linked record its reader may not read', async () => {
          const response = await request.get(
            '/api/tables/projects/records?aggregate=label_priority:max'
          )
          expect(priorityOf((await response.json()).aggregations.max)).toBe(5)
        })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 72s — one regression would boot 23 times; stories 9 to 14 stand on their own, in eight boots
  test(
    'API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-10: a hidden note neither shows nor steers through the link that points back at its project, and the lookup and trash stories after it',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(120_000)

      // ── Story 9: a hidden note neither shows nor steers through the link that points back at its project

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-10: a hidden note neither shows nor steers through the link that points back at its project', async () => {
          await startServerWithSchema(projectNotesApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedProjectNotes(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-026: a reverse lookup carries only the readable notes', async () => {
          const body = await (await request.get('/api/tables/projects/records/1')).json()
          expect(String(body.fields.note_titles)).toContain('Budget review')
          expect(JSON.stringify(body)).not.toContain('Acquisition talks')
        })

        await test.step('API-TABLES-RECORDS-GET-027: a filter on a reverse lookup finds nothing through a hidden note', async () => {
          expect(await listedIds(await request.get(noteFilter('contains', 'Kickoff')))).toEqual([
            '2',
          ])
          expect(await listedIds(await request.get(noteFilter('contains', 'Acquisition')))).toEqual(
            []
          )
        })
      }

      // ── Story 10: the trash neither filters nor sorts on a lookup its reader may not read

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-11: the trash neither filters nor sorts on a lookup its reader may not read', async () => {
          await startServerWithSchema(labelPriorityApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedLabelPriorities(executeQuery)
          await executeQuery('UPDATE projects SET deleted_at = NOW() WHERE id IN (1, 2, 3, 4)')
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-028: the trash neither filters nor sorts on a hidden lookup', async () => {
          const guess = await request.get(
            `/api/tables/projects/trash?filter=${encodeURIComponent(
              JSON.stringify({
                and: [{ field: 'label_name', operator: 'contains', value: 'Acquisition' }],
              })
            )}`
          )
          expect(await listedIds(guess)).toEqual([])
          const order = await listedIds(
            await request.get('/api/tables/projects/trash?sort=label_name:asc')
          )
          expect(Math.abs(order.indexOf('1') - order.indexOf('4'))).toBe(1)
        })
      }
      // ── Story 11: a hidden label steers no filter through a lookup of a value its view computes

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-12: a hidden label steers no filter through a lookup of a value its view computes', async () => {
          await startServerWithSchema(labelTeamsApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO teams (id, name) VALUES (1, 'Design'), (2, 'Corporate development')",
            "INSERT INTO labels (id, name, owner_id, visibility, team) VALUES (1, 'Roadmap', 'nobody', 'team', 1), (3, 'Acquisition talks', 'theo', 'private', 2)",
            "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
          ])
          const linked = await request.patch('/api/tables/projects/records/1', {
            data: { fields: { labels: [1, 3] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-GET-029: a many-to-many lookup of a computed value is masked', async () => {
          expect(await listedIds(await request.get(labelTeamsFilter('Design')))).toEqual(['1'])
          expect(await listedIds(await request.get(labelTeamsFilter('Corporate')))).toEqual([])
        })
      }

      // ── Story 12: a label, a brief or a note in the trash is copied onto no project by a lookup

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-13: a label, a brief or a note in the trash is copied onto no project by a lookup', async () => {
          await startServerWithSchema(trashedParentApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await seedTrashedParents(executeQuery, request)
        })

        await test.step('API-TABLES-RECORDS-GET-030: a trashed parent is copied by no lookup and found by no filter', async () => {
          const body = await (await request.get('/api/tables/projects/records/1')).json()
          expect(String(body.fields.note_titles)).toBe('Budget review')
          expect(body.fields.label_name ?? null).toBeNull()
          expect(body.fields.brief_summary ?? null).toBeNull()
          expect(
            await listedIds(await request.get(equalsFilter('label_name', 'Retired label')))
          ).toEqual([])
        })
      }

      // ── Story 13: a client joins a contact to its company and tags by id, on either engine

      {
        for (const dialect of BOTH_ENGINES) {
          await startServerWithSchema(linkedContactsApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          await seedLinkedContacts(request)

          await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-14: a client joins a contact to its company and tags by id, on either engine — API-TABLES-RECORDS-GET-031: the linked ids read as strings, equal to the linked records own ids', async () => {
            const contact = (await (
              await request.get('/api/tables/contacts/records/1')
            ).json()) as LinkedContact
            const company = (await (
              await request.get('/api/tables/companies/records/1')
            ).json()) as LinkedContact
            expect(contact.fields.company).toBe(company.id)
            expect(contact.fields.tags).toEqual(['1', '2'])
          })
        }
      }

      // ── Story 14: a quote reads back the site visits that point at it, on either engine

      {
        for (const dialect of BOTH_ENGINES) {
          await test.step('API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-15: a quote reads back the site visits pointing at it, on either engine', async () => {
            await startServerWithSchema(quoteVisitsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin()
            await postAll(request, QUOTE_VISITS)
          })

          await test.step('API-TABLES-RECORDS-GET-032: a one-to-many field reads the pointing ids as strings with their labels, on the record and on the list, and an empty list when none points back', async () => {
            const record = (await (
              await request.get('/api/tables/quotes/records/1')
            ).json()) as LinkedContact
            const records = (
              (await (await request.get('/api/tables/quotes/records')).json()) as {
                records: LinkedContact[]
              }
            ).records
            const listed = records.find((entry) => entry.fields.reference === 'DV-2026-0142')
            const unvisited = records.find((entry) => entry.fields.reference === 'DV-2026-0143')
            for (const quote of [record, listed]) {
              const ids = quote?.fields.site_visits as readonly string[] | undefined
              expect([...(ids ?? [])].sort(), dialect).toEqual(['1', '2'])
              const labels = quote?._display?.site_visits as readonly string[] | undefined
              expect([...(labels ?? [])].sort(), dialect).toEqual([
                'Kitchen survey, 14 Oct',
                'Worktop template, 22 Oct',
              ])
            }
            expect(unvisited?.fields.site_visits, dialect).toEqual([])
          })

          await test.step('API-TABLES-RECORDS-GET-033: a one-to-many field leaves out a pointing record in the trash, on the record and on the list', async () => {
            await postAll(request, [
              ['site_visits', { title: 'Cancelled visit, 18 Oct', quote: 1 }],
            ])
            expect((await request.delete('/api/tables/site_visits/records/3')).status()).toBe(204)
            const record = (await (
              await request.get('/api/tables/quotes/records/1')
            ).json()) as LinkedContact
            const listed = (
              (await (await request.get('/api/tables/quotes/records')).json()) as {
                records: LinkedContact[]
              }
            ).records.find((entry) => entry.fields.reference === 'DV-2026-0142')
            for (const quote of [record, listed]) {
              const ids = quote?.fields.site_visits as readonly string[] | undefined
              expect([...(ids ?? [])].sort(), dialect).toEqual(['1', '2'])
              expect(JSON.stringify(quote?._display ?? {}), dialect).not.toContain(
                'Cancelled visit'
              )
            }
          })
        }
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 49s — the link, grant and refusal stories 15 to 17 stand on their own, in five boots
  test(
    'API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-16: a link to many records follows its related table’s read rule and its own field rule, a grant admits its rows, and an unreadable table answers as none',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      signIn,
    }) => {
      test.setTimeout(120_000)

      // ── Story 15: a link to many records follows its related table's read rule and its own field rule

      {
        await startServerWithSchema(crewQuotesApp([]), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await postAll(request, CREW_QUOTE)

        await test.step('API-TABLES-RECORDS-GET-034: a link to many records into a table its reader may not read is left out of the record, ids and labels, on the record and on the list — as a count over it is', async () => {
          const [asAdmin] = await readCrewQuote(request)
          expect([...((asAdmin.fields.site_visits as readonly string[]) ?? [])].sort()).toEqual([
            '1',
            '2',
          ])
          expect(Number(asAdmin.fields.visit_count)).toBe(2)
          expect(asAdmin.fields.suppliers).toEqual(['1'])
          await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
          const reads = await readCrewQuote(request)
          expect(reads[0].fields).not.toHaveProperty('visit_count')
          expectNoLinks(reads)
        })

        await test.step('API-TABLES-RECORDS-GET-041: his export has no column for a link, or a count, into a table he may not read', async () => {
          const csv = await request.get(
            '/api/tables/quotes/export?fields=reference,site_visits,visit_count,suppliers'
          )
          expect((await csv.text()).split('\n')[0]).toBe('reference')
        })

        await test.step('API-TABLES-RECORDS-GET-035: a link to many records that a field rule withholds from its reader is left out of the record, ids and labels, on the record and on the list', async () => {
          await startServerWithSchema(
            crewQuotesApp([
              { field: 'site_visits', read: ['admin'] },
              { field: 'suppliers', read: ['admin'] },
            ]),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await postAll(request, CREW_QUOTE)
          const [asAdmin] = await readCrewQuote(request)
          expect(asAdmin.fields.suppliers).toEqual(['1'])
          await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
          expect((await request.get('/api/tables/site_visits/records/1')).status()).toBe(200)
          expectNoLinks(await readCrewQuote(request))
        })

        await test.step('API-TABLES-RECORDS-GET-036: a count or a lookup read through a link to many records that a field rule withholds from its reader is left out of the record, on the record and on the list', async () => {
          await startServerWithSchema(
            crewQuotesApp(
              [
                { field: 'site_visits', read: ['admin'] },
                { field: 'suppliers', read: ['admin'] },
              ],
              { supplierNames: true }
            ),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await postAll(request, CREW_QUOTE)
          const [asAdmin] = await readCrewQuote(request)
          expect(Number(asAdmin.fields.visit_count)).toBe(2)
          expect(JSON.stringify(asAdmin.fields.supplier_names)).toContain('Scierie du Hainaut')
          await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
          for (const quote of await readCrewQuote(request)) {
            expect(quote?.fields).not.toHaveProperty('visit_count')
            expect(quote?.fields).not.toHaveProperty('supplier_names')
            expect(JSON.stringify(quote)).not.toContain('Scierie du Hainaut')
          }
        })

        await test.step('API-TABLES-RECORDS-GET-041: his export of every column has none for a link, a count or a lookup a field rule withholds, in CSV or JSON', async () => {
          const every = 'reference,site_visits,visit_count,suppliers,supplier_names'
          const text = await (await request.get(`/api/tables/quotes/export?fields=${every}`)).text()
          expect(text.split('\n')[0]).toBe('reference')
          expect(text).toContain('DV-2026-0142')
          expect(text).not.toContain('Scierie du Hainaut')
          const json = (await (
            await request.get(`/api/tables/quotes/export?format=json&fields=${every}`)
          ).json()) as readonly Readonly<Record<string, unknown>>[]
          expect(json.map((row) => Object.keys(row).filter((key) => key !== 'id'))).toEqual([
            ['reference'],
          ])
        })
      }

      // ── Story 16: on a scope table a grant admits its rows; a row with no readable field is no row
      // The quotes' own field rules leave a member no field of them, so Hugo,
      // shown the clients' link where a viewer is not, reads only his grant.

      {
        await startServerWithSchema(ruledQuotesApp, { freshDatabase: true })
        const lucas = await createAuthenticatedViewer(LUCAS)
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
        const { granted, others } = await seedGrantedQuotes(request, lucas.user.id, hugo.user.id)
        await signIn(LUCAS)

        await test.step('API-TABLES-RECORDS-GET-037: a reader holding one grant lists only the row it admits, with its readable fields', async () => {
          const body = (await (await request.get('/api/tables/quotes/records')).json()) as {
            records: { fields: Record<string, unknown> }[]
            pagination?: { total?: number }
          }
          expect(body.records.map((record) => record.fields['reference'])).toEqual(['DV-2026-0142'])
          expect(Number(body.records[0]?.fields['amount'])).toBe(18_450)
          expect(body.pagination?.total ?? body.records.length).toBe(1)
        })

        await test.step('API-TABLES-RECORDS-GET-038: she reads the granted row by its id, and every other row answers 404', async () => {
          const read = await request.get(`/api/tables/quotes/records/${granted}`)
          expect(read.status()).toBe(200)
          expect(
            ((await read.json()) as { fields: Record<string, unknown> }).fields['reference']
          ).toBe('DV-2026-0142')
          for (const id of others) {
            expect((await request.get(`/api/tables/quotes/records/${id}`)).status(), id).toBe(404)
          }
        })

        await test.step('API-TABLES-RECORDS-GET-039: a viewer is not shown the link to many records; a member shown it reads only the granted row', async () => {
          for (const read of await readLefevre(request)) {
            expect(read?.fields['name']).toBe('Lefèvre, Julien')
            expect(Object.keys(read?.fields ?? {})).not.toContain('quotes')
          }
          await signIn(HUGO)
          for (const read of await readLefevre(request)) {
            expect(read?.fields['quotes']).toEqual([granted])
            for (const id of others) expect(JSON.stringify(read)).not.toContain(`"${id}"`)
          }
        })

        await test.step('API-TABLES-RECORDS-GET-046: under field rules, a member counts only the rows he may read a field of', async () => {
          const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
            records: unknown[]
            pagination?: { total?: number }
          }
          expect(listed.pagination?.total ?? listed.records.length).toBe(1)
          const counted = await readAggregate(request, 'quotes')
          expect(counted.status).toBe(200)
          expect(counted.count).toBe(1)
        })

        await test.step('API-TABLES-RECORDS-GET-045: an aggregate agrees with the rows a grant lets the reader list — its count and its sum', async () => {
          await signIn(LUCAS)
          const bare = await readAggregate(request, 'quotes')
          const summed = await readAggregate(request, 'quotes', 'amount')
          expect(bare.status).toBe(200)
          expect(bare.count).toBe(1)
          expect(summed.count).toBe(1)
          expect(summed.sum).toBe(18_450)
        })
      }

      // ── Story 17: a table its reader may read no field of answers as one that does not exist, on every surface
      // The incident reports and the tips ride the suppliers' boot: whatever
      // trims a reader's last field away, the table answers her as missing.

      {
        await startServerWithSchema(
          {
            ...refusedSuppliersApp,
            tables: [...refusedSuppliersApp.tables, incidentReportsTable, anonymousTipsTable],
          },
          { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedViewer(LUCAS)
        const lucasKey = await createApiKey({ name: 'lucas-mcp' })
        await createAuthenticatedMember(HUGO)
        await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
        const created = await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Scierie du Hainaut' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { readonly id: string | number }
        const report = await request.post('/api/tables/incident_reports/records', {
          data: { fields: { name: 'Nadia Benali', received_on: '2026-10-14' } },
        })
        expect(report.status(), await report.text()).toBe(201)
        const { id: reportId } = (await report.json()) as { readonly id: string | number }
        const tip = await request.post('/api/tables/anonymous_tips/records', {
          data: { fields: { tip: 'The loading bay door does not lock' } },
        })
        expect(tip.status(), await tip.text()).toBe(201)
        expect((await request.get('/api/tables/anonymous_tips/records')).status()).toBe(200)
        const unknownTable = await request.get('/api/tables/warehouses/records')
        const unknownBody = (await unknownTable.json()) as { message?: string }
        await signIn(HUGO)
        expect((await request.get('/api/tables/incident_reports/records')).status()).toBe(200)
        await signIn(LUCAS)

        await test.step('API-TABLES-RECORDS-GET-040: a reader whose role may read no field of a table is answered 404 for the whole table', async () => {
          expect((await request.get('/api/tables/suppliers/records')).status()).toBe(404)
          expect((await request.get(`/api/tables/suppliers/records/${String(id)}`)).status()).toBe(
            404
          )
        })

        await test.step('API-TABLES-RECORDS-GET-042: a write-only field and the built-in defaults leave him no field of a table, which answers as one that does not exist', async () => {
          const list = await request.get('/api/tables/incident_reports/records')
          const one = await request.get(`/api/tables/incident_reports/records/${String(reportId)}`)
          const unknownOne = await request.get(`/api/tables/warehouses/records/${String(reportId)}`)
          expect(list.status()).toBe(404)
          expect(await list.json()).toEqual(unknownBody)
          expect(one.status()).toBe(404)
          expect(await one.json()).toEqual(await unknownOne.json())
          expect((await request.get('/api/tables/anonymous_tips/records')).status()).toBe(404)
        })

        await test.step('API-TABLES-RECORDS-GET-043: his export of that table answers as the export of a table that does not exist, in CSV and in JSON', async () => {
          for (const query of ['', '?format=json']) {
            const refused = await request.get(`/api/tables/suppliers/export${query}`)
            const unknown = await request.get(`/api/tables/warehouses/export${query}`)
            expect(refused.status(), query).toBe(404)
            expect(await refused.text(), query).toBe(await unknown.text())
          }
        })

        await test.step('API-TABLES-RECORDS-GET-044: her MCP list tool over that table answers as a tool the server does not have, as does one of a table out of her reach', async () => {
          await mcpClient.connect('http', asApiKey(lucasKey.key))
          const unknown = answerAsNamed(
            await mcpClient.callToolRaw('atelier_warehouses_list', {}),
            'atelier_warehouses_list'
          )
          expect(unknown.error.code).toBe(-32_601)
          expect(
            answerAsNamed(
              await mcpClient.callToolRaw('atelier_suppliers_list', {}),
              'atelier_suppliers_list'
            )
          ).toEqual(unknown)
          expect(
            answerAsNamed(
              await mcpClient.callToolRaw('atelier_payroll_list', {}),
              'atelier_payroll_list'
            )
          ).toEqual(unknown)
        })

        await test.step('API-TABLES-RECORDS-GET-046: the aggregate of a table he may read no field of answers as that of a table that does not exist', async () => {
          const refused = await readAggregate(request, 'suppliers')
          const unknown = await readAggregate(request, 'warehouses')
          expect(unknown.status).toBe(404)
          expect(refused.status).toBe(404)
          expect(refused.body).toBe(unknown.body)
        })

        await test.step('API-TABLES-RECORDS-GET-047: a write-only field and the built-in defaults leave him aggregates that answer as a missing table, while a member counts what he lists', async () => {
          const unknown = await readAggregate(request, 'warehouses')
          for (const table of ['incident_reports', 'anonymous_tips']) {
            const refused = await readAggregate(request, table)
            expect(refused.status, table).toBe(404)
            expect(refused.body, table).toBe(unknown.body)
          }
          await signIn(HUGO)
          const listed = (await (
            await request.get('/api/tables/incident_reports/records')
          ).json()) as { records: unknown[] }
          const counted = await readAggregate(request, 'incident_reports')
          expect(counted.status).toBe(200)
          expect(counted.count).toBe(listed.records.length)
        })
      }
    }
  )

  /**
   * API-TABLES-RECORDS-GET-013 — a many-to-many field lists only the linked
   * rows the reader may read. A project is labelled Roadmap, Hiring and a
   * private label another member owns: a reader who may not read it is not told that it exists.
   */
  const labelledProjectsApp = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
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
            reciprocalField: 'projects',
            allowMultiple: true,
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-GET-013: a many-to-many field lists only the linked records the reader may read, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two shared labels and one private label Theo owns, and a project
      // carrying all three, linked by the admin
      await startServerWithSchema(labelledProjectsApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
      ])
      const linked = await request.patch('/api/tables/projects/records/1', {
        data: { fields: { labels: [1, 2, 3] } },
      })
      expect(linked.ok(), await linked.text()).toBe(true)

      // AND (control): the admin reads all three links
      const asAdmin = await request.get('/api/tables/projects/records/1')
      expect(labelIdsOf((await asAdmin.json()).fields)).toEqual(['1', '2', '3'])

      // WHEN: Maya, a member who may read the project but not the private label,
      // reads the project, then the project list
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const single = await request.get('/api/tables/projects/records/1')
      const list = await request.get('/api/tables/projects/records')

      // THEN: the record lists the two shared labels, and not the private one
      expect(single.status()).toBe(200)
      const singleBody = await single.json()
      expect(labelIdsOf(singleBody.fields)).toEqual(['1', '2'])
      expect(JSON.stringify(singleBody)).not.toContain('Acquisition talks')

      // AND: so does the same record on the list
      expect(list.status()).toBe(200)
      const listBody = (await list.json()) as {
        records: ReadonlyArray<{ id: unknown; fields?: { labels?: unknown } }>
      }
      const project = listBody.records.find((record) => String(record.id) === '1')
      expect(labelIdsOf(project?.fields)).toEqual(['1', '2'])
    }
  )

  /**
   * API-TABLES-RECORDS-GET-014 — a many-to-one link to a row the reader may
   * not read keeps its key and loses its name.
   *
   * A many-to-many field lists the linked rows its reader may read (DEC-218). A many-to-one field
   * is the record's own column: its value is the key the record stores, and the reader may read the
   * record, so the key stays. What does not belong to the record is the related row's NAME, which
   * the records API adds beside it: it is left out for a reader who may not read the related row.
   */
  const primaryLabelApp = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'label',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-GET-014: a many-to-one link to a record the reader may not read keeps its key but never names it, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project filed under a shared label and one filed under a
      // private label Theo owns
      await startServerWithSchema(primaryLabelApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
      ])

      // WHEN: Maya, who may read both projects but not the private label,
      // reads each project, then the list
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const shared = await request.get('/api/tables/projects/records/2')
      const hidden = await request.get('/api/tables/projects/records/1')
      const list = await request.get('/api/tables/projects/records')

      // THEN (control): the shared label is linked and named
      expect(shared.status()).toBe(200)
      const sharedBody = await shared.json()
      expect(labelKeyOf(sharedBody.fields)).toBe('1')
      expect(JSON.stringify(sharedBody)).toContain('Roadmap')

      // THEN: the private label keeps its key on the record — it is the
      // project's own value — and its name appears nowhere
      expect(hidden.status()).toBe(200)
      const hiddenBody = await hidden.json()
      expect(labelKeyOf(hiddenBody.fields)).toBe('3')
      expect(JSON.stringify(hiddenBody)).not.toContain('Acquisition talks')

      // AND: the same holds on the list
      expect(list.status()).toBe(200)
      const listText = await list.text()
      expect(listText).toContain('Roadmap')
      expect(listText).not.toContain('Acquisition talks')
    }
  )

  /**
   * API-TABLES-RECORDS-GET-015 / -016 — a lookup through that link is the
   * related row's value, not the record's.
   *
   * `_display` leaves out the related row's NAME (-014). A `lookup` field is
   * the same value by another road: it copies a field of the related row onto
   * the record, computed in the database, so it is left out on the record and
   * on the list alike.
   */
  const labelLookupApp = {
    ...primaryLabelApp,
    tables: primaryLabelApp.tables.map((table) =>
      table.name === 'projects'
        ? {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 3,
                name: 'label_name',
                type: 'lookup' as const,
                relationshipField: 'label',
                relatedField: 'name',
              },
            ],
          }
        : table
    ),
  }

  test(
    'API-TABLES-RECORDS-GET-015: a lookup through a link to a record the reader may not read is left out of the record, while the key stays',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: projects that copy their label's name through a lookup, one
      // filed under a shared label and one under a private label Theo owns
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya, who may read both projects but not the private label, reads each
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const shared = await request.get('/api/tables/projects/records/2')
      const hidden = await request.get('/api/tables/projects/records/1')

      // THEN (control): the shared label's name is copied onto its project
      expect(shared.status()).toBe(200)
      const sharedBody = await shared.json()
      expect(sharedBody.fields.label_name).toBe('Roadmap')

      // THEN: the private label keeps its key, and the lookup of its name is left out
      expect(hidden.status()).toBe(200)
      const hiddenBody = await hidden.json()
      expect(labelKeyOf(hiddenBody.fields)).toBe('3')
      expect(hiddenBody.fields).not.toHaveProperty('label_name')
      expect(JSON.stringify(hiddenBody)).not.toContain('Acquisition talks')
    }
  )

  test(
    'API-TABLES-RECORDS-GET-016: a list leaves out the lookup of every linked record its reader may not read, and keeps the others',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same two projects and their lookups
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya lists the projects
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const list = await request.get('/api/tables/projects/records')

      // THEN: the shared label's lookup is on its row, the private one's is
      // left out, and both keys stay
      expect(list.status()).toBe(200)
      const body = (await list.json()) as {
        records: { id: number | string; fields: Record<string, unknown> }[]
      }
      const byId = new Map(body.records.map((record) => [String(record.id), record.fields]))
      expect(byId.get('2')?.label_name).toBe('Roadmap')
      expect(labelKeyOf(byId.get('1'))).toBe('3')
      expect(byId.get('1')).not.toHaveProperty('label_name')
      expect(JSON.stringify(body)).not.toContain('Acquisition talks')
    }
  )

  /**
   * API-TABLES-RECORDS-GET-017 … -021 — every other road to the same lookup.
   *
   * The lookup is judged on the raw row, before permissions and the selection
   * trim it, so a read that leaves the relationship field out — asking for the
   * lookup alone with `?fields=`, reading as a role that may not read that
   * field — judges it the same. These pin each road: the selection, the field
   * permission, the trash, the export and the grouping.
   */
  const relationshipHiddenApp = {
    ...labelLookupApp,
    tables: labelLookupApp.tables.map((table) =>
      table.name === 'projects'
        ? {
            ...table,
            permissions: {
              ...table.permissions,
              fields: [{ field: 'label', read: ['admin'] }],
            },
          }
        : table
    ),
  }

  test(
    'API-TABLES-RECORDS-GET-017: a field selection that names a lookup without its link still leaves out the lookup of a record the reader may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: projects that copy their label's name through a lookup, one
      // filed under a shared label and one under a private label Theo owns
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya asks for the lookup alone, then beside the title, on each
      // record and on the list
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const sharedAlone = await request.get('/api/tables/projects/records/2?fields=label_name')
      const hiddenAlone = await request.get('/api/tables/projects/records/1?fields=label_name')
      const hiddenWithTitle = await request.get(
        '/api/tables/projects/records/1?fields=title,label_name'
      )
      const listAlone = await request.get('/api/tables/projects/records?fields=label_name')
      const listWithTitle = await request.get(
        '/api/tables/projects/records?fields=title,label_name'
      )

      // THEN (control): the shared label's lookup is returned when asked for alone
      expect(sharedAlone.status()).toBe(200)
      expect((await sharedAlone.json()).fields.label_name).toBe('Roadmap')

      // THEN: the private label's lookup is left out of the record, whichever
      // fields are asked for, and the title asked beside it is still there
      expect(hiddenAlone.status()).toBe(200)
      const aloneBody = await hiddenAlone.json()
      expect(aloneBody.fields).not.toHaveProperty('label_name')
      expect(JSON.stringify(aloneBody)).not.toContain('Acquisition talks')
      expect(hiddenWithTitle.status()).toBe(200)
      const withTitleBody = await hiddenWithTitle.json()
      expect(withTitleBody.fields.title).toBe('Studio rebrand')
      expect(withTitleBody.fields).not.toHaveProperty('label_name')

      // AND: the same holds on the list, where the shared lookup stays
      for (const list of [listAlone, listWithTitle]) {
        expect(list.status()).toBe(200)
        const text = await list.text()
        expect(text).toContain('Roadmap')
        expect(text).not.toContain('Acquisition talks')
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-018: a reader who may not read the link itself still never reads the lookup of a record they may not read through it',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same projects, where only an admin may read the label
      // field itself, while the lookup of its name is open to every reader
      await startServerWithSchema(relationshipHiddenApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya, a member, reads each project and the list
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const shared = await request.get('/api/tables/projects/records/2')
      const hidden = await request.get('/api/tables/projects/records/1')
      const list = await request.get('/api/tables/projects/records')

      // THEN (control): the label field is withheld from her, and the shared
      // label's name still reaches her through the lookup
      expect(shared.status()).toBe(200)
      const sharedBody = await shared.json()
      expect(sharedBody.fields).not.toHaveProperty('label')
      expect(sharedBody.fields.label_name).toBe('Roadmap')

      // THEN: the private label's name reaches her by no road
      expect(hidden.status()).toBe(200)
      const hiddenBody = await hidden.json()
      expect(hiddenBody.fields).not.toHaveProperty('label_name')
      expect(JSON.stringify(hiddenBody)).not.toContain('Acquisition talks')
      expect(list.status()).toBe(200)
      expect(await list.text()).not.toContain('Acquisition talks')
    }
  )

  test(
    'API-TABLES-RECORDS-GET-019: the trash leaves out the lookup of a linked record its reader may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: both projects were moved to the trash
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)
      await executeQuery('UPDATE projects SET deleted_at = NOW() WHERE id IN (1, 2)')

      // WHEN: Maya lists the trash
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const trash = await request.get('/api/tables/projects/trash')

      // THEN: both deleted projects are listed, the shared label's lookup is
      // on its row, and the private label's name appears nowhere
      expect(trash.status()).toBe(200)
      const text = await trash.text()
      expect(text).toContain('Website refresh')
      expect(text).toContain('Studio rebrand')
      expect(text).toContain('Roadmap')
      expect(text).not.toContain('Acquisition talks')
    }
  )

  test(
    'API-TABLES-RECORDS-GET-020: an export keeps the lookup column and the value of every linked record its reader may read, and leaves out the others',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same two projects and their lookups
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya exports the title and the lookup to CSV
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const csv = await request.get('/api/tables/projects/export?fields=title,label_name')

      // THEN: the export carries the lookup column it was asked for, both
      // projects are exported, the shared label's name with its project, and
      // the private label's name nowhere
      expect(csv.status()).toBe(200)
      const text = await csv.text()
      expect(text.split('\n')[0]).toBe('title,label_name')
      expect(text).toContain('Website refresh')
      expect(text).toContain('Studio rebrand')
      expect(text).toContain('Roadmap')
      expect(text).not.toContain('Acquisition talks')
    }
  )

  test(
    'API-TABLES-RECORDS-GET-021: grouping a list by a lookup never names a linked record its reader may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same two projects and their lookups
      await startServerWithSchema(labelLookupApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelLookup(executeQuery)

      // WHEN: Maya lists the projects grouped by their label's name
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const grouped = await request.get('/api/tables/projects/records?groupBy=label_name')

      // THEN: the shared label names its group, and the private label names
      // neither a group nor a row
      expect(grouped.status()).toBe(200)
      const text = await grouped.text()
      expect(text).toContain('Roadmap')
      expect(text).toContain('Studio rebrand')
      expect(text).not.toContain('Acquisition talks')
    }
  )

  /**
   * API-TABLES-RECORDS-GET-022 — a lookup through a many-to-many link.
   *
   * A many-to-many field lists the linked rows its reader may read (GET-013), and a lookup through
   * a hidden many-to-one link is left out (-015). A lookup through a many-to-many link copies the
   * related field of EVERY linked row. The lookup carries the values of the linked rows its reader
   * may read, as the link itself does; when none remains it is left out, as a hidden many-to-one's
   * is (DEC-222 point 3).
   */
  const labelNamesApp = {
    ...labelledProjectsApp,
    tables: labelledProjectsApp.tables.map((table) =>
      table.name === 'projects'
        ? {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 3,
                name: 'label_names',
                type: 'lookup' as const,
                relationshipField: 'labels',
                relatedField: 'name',
              },
            ],
          }
        : table
    ),
  }

  test(
    'API-TABLES-RECORDS-GET-022: a lookup through a many-to-many link carries only the values of the linked records its reader may read, on the record, on the list and in a grouping',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project labelled Roadmap and a private label Theo owns, and
      // one labelled Roadmap and Hiring, linked by the admin
      await startServerWithSchema(labelNamesApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand'), (2, 'Website refresh')",
      ])
      for (const [id, labels] of [
        ['1', [1, 3]],
        ['2', [1, 2]],
      ] as const) {
        const linked = await request.patch(`/api/tables/projects/records/${id}`, {
          data: { fields: { labels } },
        })
        expect(linked.ok(), await linked.text()).toBe(true)
      }

      // WHEN: Maya, who may read both projects but not the private label,
      // reads each project, asks for the lookup alone, and lists them
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const shared = await request.get('/api/tables/projects/records/2')
      const hidden = await request.get('/api/tables/projects/records/1')
      const hiddenAlone = await request.get('/api/tables/projects/records/1?fields=label_names')
      const list = await request.get('/api/tables/projects/records')
      const grouped = await request.get('/api/tables/projects/records?groupBy=label_names')

      // THEN (control): a project whose labels she may all read names them all
      expect(shared.status()).toBe(200)
      const sharedNames = String((await shared.json()).fields.label_names)
      expect(sharedNames).toContain('Roadmap')
      expect(sharedNames).toContain('Hiring')

      // THEN: the other names the shared label and never the private one,
      // however it is read
      for (const response of [hidden, hiddenAlone]) {
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(String(body.fields.label_names)).toContain('Roadmap')
        expect(JSON.stringify(body)).not.toContain('Acquisition talks')
      }
      expect(list.status()).toBe(200)
      const listText = await list.text()
      expect(listText).toContain('Hiring')
      expect(listText).not.toContain('Acquisition talks')
      // A group is named by the lookup's value, so it names no private label either
      expect(grouped.status()).toBe(200)
      expect(await grouped.text()).not.toContain('Acquisition talks')
    }
  )

  /**
   * API-TABLES-RECORDS-GET-023 … -025 — a hidden lookup value steers no list.
   * The list is filtered, sorted and aggregated in the database, on the value
   * itself. A filter, a sort or an aggregate naming a lookup the reader may not read for a row
   * evaluates that row as if the lookup were empty (DEC-222 point 4).
   */
  const labelPriorityApp = {
    ...labelLookupApp,
    tables: labelLookupApp.tables.map((table) =>
      table.name === 'labels'
        ? {
            ...table,
            fields: [...table.fields, { id: 4, name: 'priority', type: 'integer' as const }],
          }
        : {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 4,
                name: 'label_priority',
                type: 'lookup' as const,
                relationshipField: 'label',
                relatedField: 'priority',
              },
            ],
          }
    ),
  }

  test(
    'API-TABLES-RECORDS-GET-023: a filter on a lookup treats the value of a linked record its reader may not read as empty',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project under a private label Theo owns, two under shared
      // labels, and one with no label
      await startServerWithSchema(labelPriorityApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelPriorities(executeQuery)

      // WHEN: Maya filters the projects on their label's name — on a guess at
      // the private label, on a shared label, and on having no label name
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const byGuess = await request.get(lookupFilter('contains', 'Acquisition'))
      const byExactGuess = await request.get(lookupFilter('equals', 'Acquisition talks'))
      const byShared = await request.get(lookupFilter('equals', 'Roadmap'))
      const byEmpty = await request.get(lookupFilter('isEmpty', null))

      // THEN (control): the shared label finds its project
      expect(byShared.status()).toBe(200)
      expect(await listedIds(byShared)).toEqual(['2'])

      // THEN: no guess at the private label finds anything
      expect(byGuess.status()).toBe(200)
      expect(await listedIds(byGuess)).toEqual([])
      expect(byExactGuess.status()).toBe(200)
      expect(await listedIds(byExactGuess)).toEqual([])

      // AND: the project whose label name she may not read is one she sees
      // with no label name, and filters as one
      expect(byEmpty.status()).toBe(200)
      expect([...(await listedIds(byEmpty))].sort()).toEqual(['1', '4'])
    }
  )

  test(
    'API-TABLES-RECORDS-GET-024: a sort on a lookup places a record whose linked record its reader may not read among the empty values',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same four projects
      await startServerWithSchema(labelPriorityApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelPriorities(executeQuery)

      // WHEN: Maya sorts the projects by their label's name, both ways
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const ascending = await listedIds(
        await request.get('/api/tables/projects/records?sort=label_name:asc&fields=title')
      )
      const descending = await listedIds(
        await request.get('/api/tables/projects/records?sort=label_name:desc&fields=title')
      )

      // THEN (control): the shared labels are in order — Hiring before Roadmap
      expect(ascending.indexOf('3')).toBeLessThan(ascending.indexOf('2'))
      expect(descending.indexOf('2')).toBeLessThan(descending.indexOf('3'))

      // THEN: the private label's project sorts beside the project with no
      // label, both ways — its label's name steers nothing
      for (const order of [ascending, descending]) {
        expect(order).toHaveLength(4)
        expect(Math.abs(order.indexOf('1') - order.indexOf('4'))).toBe(1)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-025: an aggregate over a lookup counts nothing from a linked record its reader may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same four projects, whose labels carry a priority — 9 for
      // the private label, 2 and 5 for the shared ones
      await startServerWithSchema(labelPriorityApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelPriorities(executeQuery)

      // AND (control): the admin, who may read every label, sees the highest at 9
      const asAdmin = await request.get(
        '/api/tables/projects/records?aggregate=label_priority:max,label_priority:sum'
      )
      expect(asAdmin.status()).toBe(200)
      const adminAggregations = (await asAdmin.json()).aggregations
      expect(priorityOf(adminAggregations.max)).toBe(9)
      expect(priorityOf(adminAggregations.sum)).toBe(16)

      // WHEN: Maya asks for the same aggregates
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const asMaya = await request.get(
        '/api/tables/projects/records?aggregate=label_priority:max,label_priority:sum'
      )

      // THEN: they are computed over the priorities she may read only
      expect(asMaya.status()).toBe(200)
      const aggregations = (await asMaya.json()).aggregations
      expect(priorityOf(aggregations.max)).toBe(5)
      expect(priorityOf(aggregations.sum)).toBe(7)
    }
  )

  /**
   * API-TABLES-RECORDS-GET-026 … -029 — the same rule on the other shapes of lookup (DEC-223 point
   * 6).
   *
   * -023 … -025 hold it through a key column and through a many-to-many link. These hold it
   * elsewhere:
   *
   * - -026: a lookup declared through the link a RELATED table holds (a note's `project`, read on
   *   the project).
   * - -027: a filter naming that same lookup.
   * - -028: a filter or a sort on a lookup in the trash.
   * - -029: a many-to-many lookup of a value the linked table's VIEW computes: the mask reads the
   *   related relation by its name, which IS the view.
   */

  /**
   * Projects whose notes point back at them: a note's `project` is the link,
   * and the project reads its notes' titles and hours through lookups declared
   * on the project — the reverse of a many-to-one, one project to many notes.
   * A note is team-wide or private to its owner, as a label is above.
   */
  const projectNotesApp = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'note_titles',
            type: 'lookup' as const,
            relationshipField: 'project',
            relatedField: 'title',
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
      {
        id: 2,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
          {
            id: 4,
            name: 'project',
            type: 'relationship' as const,
            relatedTable: 'projects',
            relationType: 'many-to-one' as const,
            displayField: 'title',
          },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-GET-026: a lookup through the records that link back carries only the values of the ones its reader may read, on the record, on the list and in a grouping',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio rebrand holds a team note and a note private to Theo,
      // and each project a team note since moved to the trash
      await startServerWithSchema(projectNotesApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedProjectNotes(executeQuery)
      await executeQuery(
        "INSERT INTO notes (id, title, owner_id, visibility, project, deleted_at) VALUES (4, 'Retired brief', 'nobody', 'team', 1, NOW()), (5, 'Retired outline', 'nobody', 'team', 2, NOW())"
      )

      // AND (control): the admin reads both live titles on the rebrand, and no
      // trashed note's — a trashed note contributes nothing, as to a rollup
      const asAdmin = await request.get('/api/tables/projects/records/1')
      expect(asAdmin.status()).toBe(200)
      const adminTitles = String((await asAdmin.json()).fields.note_titles)
      expect(adminTitles).toContain('Acquisition talks')
      expect(adminTitles).not.toContain('Retired')

      // WHEN: Maya, who may read every project but not Theo's note, reads the
      // rebrand, lists the projects and groups them by their notes' titles
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const record = await request.get('/api/tables/projects/records/1')
      const list = await request.get('/api/tables/projects/records')
      const grouped = await request.get('/api/tables/projects/records?groupBy=note_titles')

      // THEN (control): the team note's title is still copied onto the rebrand
      expect(record.status()).toBe(200)
      const body = await record.json()
      expect(String(body.fields.note_titles)).toContain('Budget review')

      // THEN: the private note's title appears on neither
      expect(JSON.stringify(body)).not.toContain('Acquisition talks')
      expect(list.status()).toBe(200)
      const listText = await list.text()
      expect(listText).toContain('Kickoff agenda')
      expect(listText).not.toContain('Acquisition talks')
      expect(grouped.status()).toBe(200)
      expect(await grouped.text()).not.toContain('Acquisition talks')

      // THEN: no trashed note's title is on either project, nor does a filter
      // find a project through one
      expect(listText).not.toContain('Retired')
      expect(await listedIds(await request.get(noteFilter('contains', 'Retired')))).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-GET-027: a filter on a lookup through the records that link back treats the ones its reader may not read as absent',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same three projects and their notes
      await startServerWithSchema(projectNotesApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedProjectNotes(executeQuery)

      // WHEN: Maya filters the projects on their notes' titles — on a guess at
      // Theo's note, and on a team note
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const byGuess = await request.get(noteFilter('contains', 'Acquisition'))
      const byShared = await request.get(noteFilter('contains', 'Kickoff'))

      // THEN (control): the team note finds its project
      expect(byShared.status()).toBe(200)
      expect(await listedIds(byShared)).toEqual(['2'])

      // THEN: the guess at the private note finds nothing
      expect(byGuess.status()).toBe(200)
      expect(await listedIds(byGuess)).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-GET-028: a filter or a sort on a lookup in the trash treats the value of a linked record its reader may not read as empty',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four labelled projects, all moved to the trash
      await startServerWithSchema(labelPriorityApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedLabelPriorities(executeQuery)
      await executeQuery('UPDATE projects SET deleted_at = NOW() WHERE id IN (1, 2, 3, 4)')

      // WHEN: Maya filters the trash on a guess at the private label, and on a
      // shared one, then sorts it by label name
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const byGuess = await request.get(trashLookupFilter('contains', 'Acquisition'))
      const byShared = await request.get(trashLookupFilter('equals', 'Roadmap'))
      const sorted = await request.get('/api/tables/projects/trash?sort=label_name:asc')

      // THEN (control): the shared label finds its deleted project, and the
      // sort puts Hiring before Roadmap
      expect(byShared.status()).toBe(200)
      expect(await listedIds(byShared)).toEqual(['2'])
      expect(sorted.status()).toBe(200)
      const order = await listedIds(sorted)
      expect(order.indexOf('3')).toBeLessThan(order.indexOf('2'))

      // THEN: no guess at the private label finds anything, and its project
      // sorts beside the project with no label
      expect(byGuess.status()).toBe(200)
      expect(await listedIds(byGuess)).toEqual([])
      expect(order).toHaveLength(4)
      expect(Math.abs(order.indexOf('1') - order.indexOf('4'))).toBe(1)
    }
  )

  /**
   * Projects labelled many-to-many, whose labels each belong to a team: the
   * project reads its labels' team names through a lookup of the label's own
   * lookup — a column only the labels' VIEW computes, never their table.
   */
  const labelTeamsApp = {
    ...labelledProjectsApp,
    tables: [
      {
        id: 3,
        name: 'teams',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
        permissions: { read: 'authenticated' as const },
      },
      ...labelledProjectsApp.tables.map((table) =>
        table.name === 'labels'
          ? {
              ...table,
              fields: [
                ...table.fields,
                {
                  id: 4,
                  name: 'team',
                  type: 'relationship' as const,
                  relatedTable: 'teams',
                  relationType: 'many-to-one' as const,
                  displayField: 'name',
                },
                {
                  id: 5,
                  name: 'team_name',
                  type: 'lookup' as const,
                  relationshipField: 'team',
                  relatedField: 'name',
                },
              ],
            }
          : {
              ...table,
              fields: [
                ...table.fields,
                {
                  id: 3,
                  name: 'label_teams',
                  type: 'lookup' as const,
                  relationshipField: 'labels',
                  relatedField: 'team_name',
                },
              ],
            }
      ),
    ],
  }

  test(
    'API-TABLES-RECORDS-GET-029: a filter on a many-to-many lookup of a value the linked records compute treats the ones its reader may not read as absent',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project labelled Roadmap (the design team's) and Theo's
      // private label (corporate development's), and one labelled Roadmap only
      await startServerWithSchema(labelTeamsApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO teams (id, name) VALUES (1, 'Design'), (2, 'Corporate development')",
        "INSERT INTO labels (id, name, owner_id, visibility, team) VALUES (1, 'Roadmap', 'nobody', 'team', 1), (3, 'Acquisition talks', 'theo', 'private', 2)",
        "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand'), (2, 'Website refresh')",
      ])
      for (const [id, labels] of [
        ['1', [1, 3]],
        ['2', [1]],
      ] as const) {
        const linked = await request.patch(`/api/tables/projects/records/${id}`, {
          data: { fields: { labels } },
        })
        expect(linked.ok(), await linked.text()).toBe(true)
      }

      // AND (control): the admin, who may read every label, finds the rebrand
      // through the private label's team — the lookup does carry it
      expect(await listedIds(await request.get(labelTeamsFilter('Corporate')))).toEqual(['1'])

      // WHEN: Maya filters the projects on their labels' teams
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const byGuess = await request.get(labelTeamsFilter('Corporate'))
      const byShared = await request.get(labelTeamsFilter('Design'))

      // THEN (control): the shared label's team finds both projects
      expect(byShared.status()).toBe(200)
      expect([...(await listedIds(byShared))].sort()).toEqual(['1', '2'])

      // THEN: the private label's team finds nothing
      expect(byGuess.status()).toBe(200)
      expect(await listedIds(byGuess)).toEqual([])
    }
  )

  /**
   * API-TABLES-RECORDS-GET-030 — a lookup never reads a linked record in the
   * trash, through a link to one record as through a link to many.
   *
   * A trashed record contributes nothing to a lookup, through MANY records — a many-to-many or the
   * records that link back — or through ONE, because a trashed row is logically gone and
   * contributes nothing to a rollup or a count over the same link. The lookup is empty for every
   * reader, the administrator included (DEC-228 point 2) — the key the project stores stays,
   * because it is the project's own value.
   */
  const trashedParentApp = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 3,
        name: 'briefs',
        fields: [{ id: 1, name: 'summary', type: 'single-line-text' as const, required: true }],
        permissions: { read: 'authenticated' as const },
      },
      {
        id: 4,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'project',
            type: 'relationship' as const,
            relatedTable: 'projects',
            relationType: 'many-to-one' as const,
            displayField: 'title',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'label',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
          {
            id: 3,
            name: 'label_name',
            type: 'lookup' as const,
            relationshipField: 'label',
            relatedField: 'name',
          },
          {
            id: 4,
            name: 'brief',
            type: 'relationship' as const,
            relatedTable: 'briefs',
            relationType: 'one-to-one' as const,
            displayField: 'summary',
          },
          {
            id: 5,
            name: 'brief_summary',
            type: 'lookup' as const,
            relationshipField: 'brief',
            relatedField: 'summary',
          },
          {
            id: 6,
            name: 'note_titles',
            type: 'lookup' as const,
            relationshipField: 'project',
            relatedField: 'title',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-GET-030: a lookup never reads a linked record in the trash, through a link to one record as through a link to many, for any reader',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio rebrand is filed under a label (many-to-one) and a
      // brief (one-to-one) that were both moved to the trash, and holds a live
      // note and a trashed one; the website refresh is filed under live ones
      await startServerWithSchema(trashedParentApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await seedTrashedParents(executeQuery, request)

      // WHEN: the administrator reads the rebrand, and filters the projects on
      // the trashed label's name and the trashed brief's summary
      const asAdmin = await request.get('/api/tables/projects/records/1')
      const byLabel = await request.get(equalsFilter('label_name', 'Retired label'))
      const byBrief = await request.get(equalsFilter('brief_summary', 'Retired brief'))

      // THEN (control): the live label and brief are copied onto the refresh,
      // and through many — the notes that link back — the trashed note is left out
      const refresh = await (await request.get('/api/tables/projects/records/2')).json()
      expect(refresh.fields.label_name).toBe('Roadmap')
      expect(refresh.fields.brief_summary).toBe('Launch plan')
      expect(asAdmin.status()).toBe(200)
      const adminBody = await asAdmin.json()
      expect(String(adminBody.fields.note_titles)).toBe('Budget review')

      // THEN: the rebrand keeps the keys it stores, and copies nothing from the
      // trashed label or brief — the administrator reads both lookups empty
      expect(labelKeyOf(adminBody.fields)).toBe('2')
      expect(adminBody.fields.label_name ?? null).toBeNull()
      expect(adminBody.fields.brief_summary ?? null).toBeNull()

      // AND: no filter finds the rebrand through a trashed parent
      expect(await listedIds(byLabel)).toEqual([])
      expect(await listedIds(byBrief)).toEqual([])

      // WHEN: Maya, who may read every label, reads the rebrand and the list
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const asMaya = await (await request.get('/api/tables/projects/records/1')).json()
      const mayaList = await request.get('/api/tables/projects/records')

      // THEN: she reads the same empty lookups the administrator reads, and no
      // trashed value appears on the list
      expect(asMaya.fields.label_name ?? null).toBeNull()
      expect(asMaya.fields.brief_summary ?? null).toBeNull()
      expect(await mayaList.text()).not.toMatch(/"(label_name|brief_summary)":"Retired/)
    }
  )

  // A record reads its own id as a string; the ids a relationship stores are record ids too, so
  // they read as strings as well — a many-to-one key as `'1'`, a many-to-many list as `['1', '2']`
  // — on the record and on the list, with the `_display` labels beside them.
  test(
    'API-TABLES-RECORDS-GET-031: a record read names its linked records by their ids as strings — the many-to-one key and every many-to-many key, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a contact at Acme tagged vip and partner
        await startServerWithSchema(linkedContactsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await seedLinkedContacts(request)

        // WHEN: the contact is read on its own and on the list
        const single = await request.get('/api/tables/contacts/records/1')
        expect(single.status()).toBe(200)
        const record = (await single.json()) as LinkedContact
        const list = await request.get('/api/tables/contacts/records')
        const [listed] = ((await list.json()) as { records: LinkedContact[] }).records

        // THEN: both read the company and the tags as the string ids their own
        // records carry, and keep naming them in `_display`
        for (const contact of [record, listed]) {
          expect(contact?.fields.company).toBe('1')
          expect(contact?.fields.tags).toEqual(['1', '2'])
          expect(contact?._display).toEqual({ company: 'Acme', tags: ['vip', 'partner'] })
        }
      }
    }
  )

  // A one-to-many relationship stores nothing on its own row: its links are
  // the related rows whose many-to-one key points back (`reciprocalField`).
  // The contract mirrors GET-031: the ids of the pointing rows, as strings,
  // with their labels under `_display`, on the record and on the list.
  const quoteVisitsApp = {
    name: 'joinery-quote-visits',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'site_visits',
            type: 'relationship' as const,
            relatedTable: 'site_visits',
            relationType: 'one-to-many',
            reciprocalField: 'quote',
            displayField: 'title',
          },
        ],
      },
      {
        id: 2,
        name: 'site_visits',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'quote',
            type: 'relationship' as const,
            relatedTable: 'quotes',
            relationType: 'many-to-one',
            displayField: 'reference',
          },
        ],
      },
    ],
  } as const

  /** Post records in order, each answering 201. */
  const postAll = async (
    request: {
      post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
    },
    writes: readonly (readonly [string, Record<string, unknown>])[]
  ): Promise<void> => {
    for (const [table, data] of writes) {
      expect((await request.post(`/api/tables/${table}/records`, { data })).status()).toBe(201)
    }
  }

  /** DV-2026-0142 (1), visited twice; DV-2026-0143 (2), visited by nobody. */
  const QUOTE_VISITS: readonly (readonly [string, Record<string, unknown>])[] = [
    ['quotes', { reference: 'DV-2026-0142' }],
    ['quotes', { reference: 'DV-2026-0143' }],
    ['site_visits', { title: 'Kitchen survey, 14 Oct', quote: 1 }],
    ['site_visits', { title: 'Worktop template, 22 Oct', quote: 1 }],
  ]

  test(
    'API-TABLES-RECORDS-GET-032: a one-to-many field reads the ids of the records pointing back at the record, as strings, with their labels under _display — on the record and on the list — and an empty list when none points back',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: quote DV-2026-0142 with two site visits whose `quote` points at
        // it, and quote DV-2026-0143 that no visit points at
        await startServerWithSchema(quoteVisitsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await postAll(request, QUOTE_VISITS)

        // WHEN: the visited quote is read on its own and on the list
        const single = await request.get('/api/tables/quotes/records/1')
        expect(single.status()).toBe(200)
        const record = (await single.json()) as LinkedContact
        const list = await request.get('/api/tables/quotes/records')
        expect(list.status()).toBe(200)
        const records = ((await list.json()) as { records: LinkedContact[] }).records
        const listed = records.find((entry) => entry.fields.reference === 'DV-2026-0142')
        const unvisited = records.find((entry) => entry.fields.reference === 'DV-2026-0143')

        // THEN: both read the two visits by their ids as strings, and name
        // them by their titles under `_display`
        for (const quote of [record, listed]) {
          const ids = quote?.fields.site_visits as readonly string[] | undefined
          expect([...(ids ?? [])].sort(), dialect).toEqual(['1', '2'])
          const labels = quote?._display?.site_visits as readonly string[] | undefined
          expect([...(labels ?? [])].sort(), dialect).toEqual([
            'Kitchen survey, 14 Oct',
            'Worktop template, 22 Oct',
          ])
        }

        // AND: the quote nobody visited reads an empty list, not a missing key
        expect(unvisited?.fields.site_visits, dialect).toEqual([])
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-033: a one-to-many field leaves out a pointing record in the trash, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 with three site visits, the third cancelled
      // and moved to the trash
      await startServerWithSchema(quoteVisitsApp)
      await createAuthenticatedAdmin()
      await postAll(request, [
        ...QUOTE_VISITS,
        ['site_visits', { title: 'Cancelled visit, 18 Oct', quote: 1 }],
      ])
      expect((await request.delete('/api/tables/site_visits/records/3')).status()).toBe(204)

      // Control: the cancelled visit is in the trash, not gone — it still
      // points at the quote
      const trashed = await request.get('/api/tables/site_visits/records/3?includeDeleted=true')
      expect(trashed.status()).toBe(200)

      // WHEN: the quote is read on its own and on the list
      const record = (await (
        await request.get('/api/tables/quotes/records/1')
      ).json()) as LinkedContact
      const listed = (
        (await (await request.get('/api/tables/quotes/records')).json()) as {
          records: LinkedContact[]
        }
      ).records.find((entry) => entry.fields.reference === 'DV-2026-0142')

      // THEN: both list the two live visits, and the cancelled one appears
      // neither by id nor by name
      for (const quote of [record, listed]) {
        const ids = quote?.fields.site_visits as readonly string[] | undefined
        expect([...(ids ?? [])].sort()).toEqual(['1', '2'])
        expect(JSON.stringify(quote?._display ?? {})).not.toContain('Cancelled visit')
      }
    }
  )

  // A link to many reads another table's rows. To a reader that table refuses,
  // the list of ids is itself an answer — that the rows exist, and how many —
  // exactly what a count over the same link is withheld for. The link is a field of the record,
  // too, so a field rule withholding it holds.
  const crewQuotesApp = (
    quoteFieldRules: readonly { readonly field: string; readonly read: readonly string[] }[],
    options: { readonly supplierNames?: boolean } = {}
  ) =>
    ({
      name: 'joinery-crew-quotes',
      auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      tables: [
        {
          id: 1,
          name: 'quotes',
          fields: [
            { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'site_visits',
              type: 'relationship' as const,
              relatedTable: 'site_visits',
              relationType: 'one-to-many',
              reciprocalField: 'quote',
              displayField: 'title',
            },
            {
              id: 3,
              name: 'visit_count',
              type: 'count' as const,
              relationshipField: 'site_visits',
            },
            {
              id: 4,
              name: 'suppliers',
              type: 'relationship' as const,
              relatedTable: 'suppliers',
              relationType: 'many-to-many',
              reciprocalField: 'quotes',
              displayField: 'name',
            },
            ...(options.supplierNames === true
              ? [
                  {
                    id: 5,
                    name: 'supplier_names',
                    type: 'lookup' as const,
                    relationshipField: 'suppliers',
                    relatedField: 'name',
                  },
                ]
              : []),
          ],
          permissions: {
            read: 'all',
            create: ['admin'],
            update: ['admin'],
            delete: ['admin'],
            fields: quoteFieldRules,
          },
        },
        {
          id: 2,
          name: 'site_visits',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'quote',
              type: 'relationship' as const,
              relatedTable: 'quotes',
              relationType: 'many-to-one',
              displayField: 'reference',
            },
          ],
          permissions: {
            read: quoteFieldRules.length === 0 ? ['admin'] : ['admin', 'member'],
            create: ['admin'],
            update: ['admin'],
            delete: ['admin'],
          },
        },
        {
          id: 3,
          name: 'suppliers',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'quotes',
              type: 'relationship' as const,
              relatedTable: 'quotes',
              relationType: 'many-to-many',
              reciprocalField: 'suppliers',
            },
          ],
          permissions: {
            read: quoteFieldRules.length === 0 ? ['admin'] : ['admin', 'member'],
            create: ['admin'],
            update: ['admin'],
            delete: ['admin'],
          },
        },
      ],
    }) as const

  /** DV-2026-0142, visited twice and supplied by a sawmill. */
  const CREW_QUOTE: readonly (readonly [string, Record<string, unknown>])[] = [
    ['quotes', { reference: 'DV-2026-0142' }],
    ['site_visits', { title: 'Kitchen survey, 14 Oct', quote: 1 }],
    ['site_visits', { title: 'Worktop template, 22 Oct', quote: 1 }],
    ['suppliers', { name: 'Scierie du Hainaut', quotes: [1] }],
  ]

  test(
    'API-TABLES-RECORDS-GET-034: a link to many records into a table its reader may not read is left out of the record, ids and labels, on the record and on the list — as a count over it is',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: quote DV-2026-0142, visited twice and supplied by a sawmill —
      // quotes open to every reader, visits and suppliers to admins only
      await startServerWithSchema(crewQuotesApp([]))
      await createAuthenticatedAdmin()
      await postAll(request, CREW_QUOTE)

      // CONTROL: the admin reads both visits, their count and the supplier
      const [asAdmin] = await readCrewQuote(request)
      expect([...((asAdmin.fields.site_visits as readonly string[]) ?? [])].sort()).toEqual([
        '1',
        '2',
      ])
      expect(Number(asAdmin.fields.visit_count)).toBe(2)
      expect(asAdmin.fields.suppliers).toEqual(['1'])

      // WHEN: Hugo, a member whom neither the visits nor the suppliers admit,
      // reads the quote and the list
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
      const reads = await readCrewQuote(request)

      // CONTROL: the count over the visits is withheld from him
      expect(reads[0].fields).not.toHaveProperty('visit_count')

      // THEN: neither link names a record he may not read
      expectNoLinks(reads)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-035: a link to many records that a field rule withholds from its reader is left out of the record, ids and labels, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same quote, where members read the visits and the suppliers
      // tables but the quote's two links are admin-only fields
      await startServerWithSchema(
        crewQuotesApp([
          { field: 'site_visits', read: ['admin'] },
          { field: 'suppliers', read: ['admin'] },
        ])
      )
      await createAuthenticatedAdmin()
      await postAll(request, CREW_QUOTE)

      // CONTROL: the admin reads both links
      const [asAdmin] = await readCrewQuote(request)
      expect(asAdmin.fields.suppliers).toEqual(['1'])

      // WHEN: Hugo, a member, reads the quote and the list
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })

      // CONTROL: the visits table itself answers him
      expect((await request.get('/api/tables/site_visits/records/1')).status()).toBe(200)

      // THEN: the quote holds neither field the rule withholds
      expectNoLinks(await readCrewQuote(request))
    }
  )

  // A value derived through a link to many records the reader may not read
  // — a count, a lookup — is left out with the link.
  test(
    'API-TABLES-RECORDS-GET-036: a count or a lookup read through a link to many records that a field rule withholds from its reader is left out of the record, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the -035 quote, where members read the visits and the suppliers
      // tables but the quote's two links are admin-only fields — and the quote
      // copies its suppliers' names through a lookup
      await startServerWithSchema(
        crewQuotesApp(
          [
            { field: 'site_visits', read: ['admin'] },
            { field: 'suppliers', read: ['admin'] },
          ],
          { supplierNames: true }
        )
      )
      await createAuthenticatedAdmin()
      await postAll(request, CREW_QUOTE)

      // CONTROL: the admin reads the count over the visits and the supplier's
      // name through the lookup
      const [asAdmin] = await readCrewQuote(request)
      expect(Number(asAdmin.fields.visit_count)).toBe(2)
      expect(JSON.stringify(asAdmin.fields.supplier_names)).toContain('Scierie du Hainaut')

      // WHEN: Hugo, a member, reads the quote and the list
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
      const reads = await readCrewQuote(request)

      // THEN: neither the count nor the lookup over a withheld link reaches him
      for (const quote of reads) {
        expect(quote?.fields.reference).toBe('DV-2026-0142')
        expect(quote?.fields).not.toHaveProperty('visit_count')
        expect(quote?.fields).not.toHaveProperty('supplier_names')
        expect(JSON.stringify(quote)).not.toContain('Scierie du Hainaut')
      }
    }
  )

  // A scope table answers each reader the rows a grant admits. Access is
  // decided in order — the table, then the grants, then the field rules — and
  // a row in which a reader may read no field is not a row she may read: it is
  // not listed, it answers 404, and a link to many records names only the ids
  // of the rows she may read.
  const grantedQuotesApp = {
    name: 'atelier-nord-granted-quotes',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }],
      roles: [
        { name: 'viewer', label: 'Viewer' },
        { name: 'accounting-read', level: 15 },
      ],
      scopeTables: ['quotes'],
    },
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'quotes',
            type: 'relationship' as const,
            relatedTable: 'quotes',
            relationType: 'one-to-many',
            reciprocalField: 'client',
            displayField: 'reference',
          },
        ],
        permissions: {
          read: 'all',
          create: ['admin', 'member'],
          update: ['admin', 'member'],
          delete: ['admin'],
        },
      },
      {
        id: 2,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'client',
            type: 'relationship' as const,
            relatedTable: 'clients',
            relationType: 'many-to-one',
            displayField: 'name',
          },
          { id: 3, name: 'amount', type: 'decimal' as const },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer'],
          create: ['admin', 'member'],
          update: ['admin', 'member'],
          delete: ['admin'],
        },
      },
    ],
  } as const

  /** Lucas Roux, who holds the app's viewer role. */
  const LUCAS = {
    email: 'lucas@atelier-nord.example',
    password: 'LucasNord1234!',
    name: 'Lucas Roux',
  } as const

  /** Hugo Martin, who holds the app's member role. */
  const HUGO = {
    email: 'hugo@atelier-nord.example',
    password: 'HugoNord1234!',
    name: 'Hugo Martin',
  } as const

  /** A client as a reader receives it: its id, its fields and its labels. */
  type ClientRead = {
    readonly id: string | number
    readonly fields: Record<string, unknown>
    readonly _display?: unknown
  }

  /** Lefèvre as the signed-in reader lists him, then as she reads him by his id. */
  const readLefevre = async (request: APIRequestContext): Promise<readonly ClientRead[]> => {
    const list = await request.get('/api/tables/clients/records')
    expect(list.status()).toBe(200)
    const [listed] = ((await list.json()) as { records: ClientRead[] }).records
    const one = await request.get(`/api/tables/clients/records/${String(listed?.id)}`)
    expect(one.status()).toBe(200)
    return [listed!, (await one.json()) as ClientRead]
  }

  /**
   * The same workshop, where the quotes' own field rules let only the admin
   * and the invoicing role read them: a member, whose role the built-in
   * defaults would let read every quote, now reads none of their fields and
   * reads only the quotes a grant gives him — while, unlike a viewer, he is
   * still shown a client's link to its quotes.
   */
  const ruledQuotesApp = {
    ...grantedQuotesApp,
    tables: [
      grantedQuotesApp.tables[0],
      {
        ...grantedQuotesApp.tables[1],
        permissions: {
          ...grantedQuotesApp.tables[1].permissions,
          fields: [
            { field: 'reference', read: ['admin', 'accounting-read'] },
            { field: 'client', read: ['admin', 'accounting-read'] },
            { field: 'amount', read: ['admin', 'accounting-read'] },
          ],
        },
      },
    ],
  } as const

  /**
   * Lefèvre and his three quotes, with each of `granteeIds` — Lucas, who
   * holds the app's viewer role, and any other reader named — granted
   * DV-2026-0142 alone, for invoicing. Answers the quote ids.
   */
  const seedGrantedQuotes = async (
    request: APIRequestContext,
    ...granteeIds: readonly string[]
  ): Promise<{ readonly granted: string; readonly others: readonly string[] }> => {
    const client = await request.post('/api/tables/clients/records', {
      data: { fields: { name: 'Lefèvre, Julien' } },
    })
    expect(client.status(), await client.text()).toBe(201)
    const { id: clientId } = (await client.json()) as { readonly id: string | number }
    const ids: string[] = []
    for (const [reference, amount] of [
      ['DV-2026-0142', 18_450],
      ['DV-2026-0072', 9800],
      ['DV-2026-0081', 12_300],
    ] as const) {
      const quote = await request.post('/api/tables/quotes/records', {
        data: { fields: { reference, amount, client: clientId } },
      })
      expect(quote.status(), await quote.text()).toBe(201)
      ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
    }
    const [granted, ...others] = ids
    for (const userId of granteeIds) {
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: userId,
            table_slug: 'quotes',
            record_ids: [granted],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
    }
    return { granted: granted!, others }
  }

  test(
    'API-TABLES-RECORDS-GET-037: on a scope table, a reader holding one grant lists only the row it admits, with its readable fields, and no row in which she may read nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes for Lefèvre, and Lucas, an app viewer granted DV-2026-0142
      await startServerWithSchema(grantedQuotesApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      await seedGrantedQuotes(request, lucas.user.id)

      // CONTROL: the admin lists all three
      const asAdmin = await request.get('/api/tables/quotes/records')
      expect(((await asAdmin.json()) as { records: unknown[] }).records).toHaveLength(3)

      // WHEN: Lucas lists the quotes
      await signIn(LUCAS)
      const listed = await request.get('/api/tables/quotes/records')

      // THEN: one row, the quote his grant admits, with its reference and amount
      expect(listed.status()).toBe(200)
      const body = (await listed.json()) as {
        records: { fields: Record<string, unknown> }[]
        pagination?: { total?: number }
      }
      expect(body.records.map((record) => record.fields['reference'])).toEqual(['DV-2026-0142'])
      expect(Number(body.records[0]?.fields['amount'])).toBe(18_450)
      expect(body.pagination?.total ?? body.records.length).toBe(1)

      // AND: no row comes back with nothing in it
      for (const record of body.records) expect(Object.keys(record.fields)).not.toHaveLength(0)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-038: on a scope table, a reader holding one grant reads the row it admits by its id, with its readable fields, and every other row answers 404',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes for Lefèvre, and Lucas, an app viewer granted DV-2026-0142
      await startServerWithSchema(grantedQuotesApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const { granted, others } = await seedGrantedQuotes(request, lucas.user.id)

      // CONTROL: the admin reads every quote by its id
      for (const id of [granted, ...others]) {
        expect((await request.get(`/api/tables/quotes/records/${id}`)).status()).toBe(200)
      }

      // WHEN: Lucas reads the quote his grant admits
      await signIn(LUCAS)
      const read = await request.get(`/api/tables/quotes/records/${granted}`)

      // THEN: it answers with its reference and amount
      expect(read.status()).toBe(200)
      const { fields } = (await read.json()) as { fields: Record<string, unknown> }
      expect(fields['reference']).toBe('DV-2026-0142')
      expect(Number(fields['amount'])).toBe(18_450)

      // AND: each quote no grant of his names answers 404, as one that does not exist
      for (const id of others) {
        const other = await request.get(`/api/tables/quotes/records/${id}`)
        expect(other.status(), id).toBe(404)
        expect(await other.text()).not.toContain('DV-2026-00')
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-039: a viewer is not shown a link to many records, on either engine, and a reader who is shown it into a scope table reads only the rows a grant gives him, ids and labels, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: Lefèvre and his three quotes, whose fields only the admin and
        // the invoicing role read; Lucas, an app viewer, and Hugo, an app
        // member, each granted DV-2026-0142 under the invoicing role
        await startServerWithSchema(ruledQuotesApp, { databaseEngine: dialect })
        const lucas = await createAuthenticatedViewer(LUCAS)
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
        const { granted, others } = await seedGrantedQuotes(request, lucas.user.id, hugo.user.id)

        // CONTROL: the admin reads all three quotes on the client
        const [asAdmin] = await readLefevre(request)
        expect(
          [...((asAdmin?.fields['quotes'] as readonly string[]) ?? [])].sort(),
          dialect
        ).toEqual([granted, ...others].sort())

        // WHEN: Lucas reads the client, alone and in the list
        await signIn(LUCAS)
        const asLucas = await readLefevre(request)

        // THEN: he reads its name, and the built-in viewer defaults leave its
        // link to the quotes out of the record — no key, no id, no label
        for (const client of asLucas) {
          expect(client.fields['name'], dialect).toBe('Lefèvre, Julien')
          expect(Object.keys(client.fields), dialect).not.toContain('quotes')
          for (const id of [granted, ...others]) {
            expect(JSON.stringify(client.fields), dialect).not.toContain(`"${id}"`)
          }
          expect(JSON.stringify(client._display ?? {}), dialect).not.toContain('DV-2026-0')
        }

        // WHEN: Hugo, a member shown the link, reads the client
        await signIn(HUGO)
        const asHugo = await readLefevre(request)

        // THEN: the link names the quote his grant admits, and no other —
        // neither by its id nor by its label
        for (const client of asHugo) {
          expect(client.fields['name'], dialect).toBe('Lefèvre, Julien')
          expect(client.fields['quotes'], dialect).toEqual([granted])
          for (const id of others) expect(JSON.stringify(client), dialect).not.toContain(`"${id}"`)
          expect(JSON.stringify(client._display ?? {}), dialect).not.toContain('DV-2026-0072')
          expect(JSON.stringify(client._display ?? {}), dialect).not.toContain('DV-2026-0081')
        }
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-040: a reader whose role may read no field of a table is answered 404 for the whole table, on the list and on each record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the workshop's suppliers, a table every reader may open, whose
      // every field is ruled to admins and members
      await startServerWithSchema({
        name: 'atelier-nord-suppliers',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'suppliers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'iban', type: 'single-line-text' as const },
            ],
            permissions: {
              read: 'all',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
              fields: [
                { field: 'name', read: ['admin', 'member'] },
                { field: 'iban', read: ['admin', 'member'] },
              ],
            },
          },
        ],
      })
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const created = await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Scierie du Hainaut', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }

      // CONTROL: the admin lists the supplier
      expect((await request.get('/api/tables/suppliers/records')).status()).toBe(200)

      // WHEN: Lucas, an app viewer, lists the suppliers and reads the one by its id
      await signIn(LUCAS)
      const list = await request.get('/api/tables/suppliers/records')
      const one = await request.get(`/api/tables/suppliers/records/${String(id)}`)

      // THEN: both answer 404, as a table that does not exist, and print no supplier
      expect(list.status()).toBe(404)
      expect(one.status()).toBe(404)
      expect(await list.text()).not.toContain(String(id))
    }
  )

  test(
    'API-TABLES-RECORDS-GET-041: an export leaves out the column of a link to many records, a count or a lookup its reader may not read, header included',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // The columns the data table asks for when every column is shown
      const EVERY_COLUMN = 'reference,site_visits,visit_count,suppliers,supplier_names'
      const headerOf = async (url: string): Promise<readonly string[]> => {
        const csv = await request.get(url)
        expect(csv.status()).toBe(200)
        return ((await csv.text()).split('\n')[0] ?? '').split(',')
      }

      // GIVEN: the -036 quote, where members read the visits and the suppliers
      // tables but the quote's two links are admin-only fields, and the quote
      // counts its visits and copies its suppliers' names
      await startServerWithSchema(
        crewQuotesApp(
          [
            { field: 'site_visits', read: ['admin'] },
            { field: 'suppliers', read: ['admin'] },
          ],
          { supplierNames: true }
        )
      )
      await createAuthenticatedAdmin()
      await postAll(request, CREW_QUOTE)

      // CONTROL: the admin's export of every column carries all five
      expect(await headerOf(`/api/tables/quotes/export?fields=${EVERY_COLUMN}`)).toEqual([
        'reference',
        'site_visits',
        'visit_count',
        'suppliers',
        'supplier_names',
      ])

      // WHEN: Hugo, a member, exports the quotes with every column shown
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
      const named = await request.get(`/api/tables/quotes/export?fields=${EVERY_COLUMN}`)
      expect(named.status()).toBe(200)
      const text = await named.text()

      // THEN: the export holds the reference only, with no column, empty or
      // not, for either link, the count or the lookup
      expect(text.split('\n')[0]).toBe('reference')
      expect(text).toContain('DV-2026-0142')
      expect(text).not.toContain('Scierie du Hainaut')

      // AND: an export naming no column, and the JSON export, agree
      expect(await headerOf('/api/tables/quotes/export')).toEqual(['reference'])
      const json = (await (
        await request.get(`/api/tables/quotes/export?format=json&fields=${EVERY_COLUMN}`)
      ).json()) as readonly Readonly<Record<string, unknown>>[]
      expect(json.map((row) => Object.keys(row).filter((key) => key !== 'id'))).toEqual([
        ['reference'],
      ])

      // GIVEN: the -034 quote, where neither the visits nor the suppliers
      // table admits a member at all
      await startServerWithSchema(crewQuotesApp([]), { freshDatabase: true })
      await createAuthenticatedAdmin({ email: 'admin@atelier-nord.example' })
      await postAll(request, CREW_QUOTE)

      // WHEN: Hugo exports the quotes with every column shown
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })

      // THEN: neither link nor the count over the visits has a column
      expect(
        await headerOf(
          '/api/tables/quotes/export?fields=reference,site_visits,visit_count,suppliers'
        )
      ).toEqual(['reference'])
    }
  )

  /**
   * The workshop's incident reports, a table every role may open, declaring
   * no field rule and listed in no scope: the reporter's name is write-only —
   * written, then read by nobody — and the day it came in is a date, which the
   * built-in defaults keep from a viewer.
   */
  const incidentReportsTable = {
    id: 3,
    name: 'incident_reports',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const, writeOnly: true },
      { id: 2, name: 'received_on', type: 'date' as const },
    ],
    permissions: {
      read: ['admin', 'member', 'viewer'],
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
  }

  /**
   * The workshop's anonymous tips, a table every role may open whose one field
   * is write-only: no role reads any field of it but the system columns.
   */
  const anonymousTipsTable = {
    id: 4,
    name: 'anonymous_tips',
    fields: [{ id: 1, name: 'tip', type: 'single-line-text' as const, writeOnly: true }],
    permissions: {
      read: ['admin', 'member', 'viewer'],
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
  }

  test(
    'API-TABLES-RECORDS-GET-042: a reader left with no field of a table by a write-only field and the built-in role defaults, a table declaring no field rule and no scope, is answered 404 for the whole table, on the list and on each record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the workshop's incident reports — a write-only reporter's name
      // and a date the built-in defaults keep from a viewer — beside its
      // anonymous tips, whose one field is write-only
      await startServerWithSchema({
        name: 'atelier-nord-incidents',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [incidentReportsTable, anonymousTipsTable],
      })
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const created = await request.post('/api/tables/incident_reports/records', {
        data: { fields: { name: 'Nadia Benali', received_on: '2026-10-14' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }
      const tip = await request.post('/api/tables/anonymous_tips/records', {
        data: { fields: { tip: 'The loading bay door does not lock' } },
      })
      expect(tip.status(), await tip.text()).toBe(201)
      const { id: tipId } = (await tip.json()) as { readonly id: string | number }

      // CONTROL: the admin lists the report, its day and never the name
      const asAdmin = await request.get('/api/tables/incident_reports/records')
      expect(asAdmin.status()).toBe(200)
      expect(await asAdmin.text()).toContain('2026-10-14')
      expect(await asAdmin.text()).not.toContain('Nadia Benali')

      // CONTROL: the admin, who reads no field of a tip either, still lists the
      // tip and reads it by its id, its value never shown
      const tipsAsAdmin = await request.get('/api/tables/anonymous_tips/records')
      expect(tipsAsAdmin.status()).toBe(200)
      const tipsBody = (await tipsAsAdmin.json()) as { records: { id: string | number }[] }
      expect(tipsBody.records.map((record) => String(record.id))).toEqual([String(tipId)])
      const tipAsAdmin = await request.get(`/api/tables/anonymous_tips/records/${String(tipId)}`)
      expect(tipAsAdmin.status()).toBe(200)
      expect(JSON.stringify(tipsBody) + (await tipAsAdmin.text())).not.toContain('loading bay')

      // CONTROL: Hugo, a member, who reads the day, lists the report and reads it by its id
      await signIn(HUGO)
      const asHugo = (await (await request.get('/api/tables/incident_reports/records')).json()) as {
        records: { id: string | number; fields: Record<string, unknown> }[]
      }
      expect(asHugo.records.map((record) => String(record.id))).toEqual([String(id)])
      expect(
        (await request.get(`/api/tables/incident_reports/records/${String(id)}`)).status()
      ).toBe(200)

      // WHEN: Lucas, an app viewer, for whom no field of the report is left,
      // lists the reports and reads the one by its id
      await signIn(LUCAS)
      const list = await request.get('/api/tables/incident_reports/records')
      const one = await request.get(`/api/tables/incident_reports/records/${String(id)}`)

      // THEN: both answer 404 with the very body of a table that does not
      // exist, and the list names no report by its id
      const unknownList = await request.get('/api/tables/warehouses/records')
      const unknownOne = await request.get(`/api/tables/warehouses/records/${String(id)}`)
      expect(unknownList.status()).toBe(404)
      expect(list.status()).toBe(404)
      expect(await list.json()).toEqual(await unknownList.json())
      expect(one.status()).toBe(404)
      expect(await one.json()).toEqual(await unknownOne.json())

      // AND: the tips, of which he reads no field either, answer him the same 404
      const tips = await request.get('/api/tables/anonymous_tips/records')
      expect(tips.status()).toBe(404)
      expect(await tips.json()).toEqual(await unknownList.json())
    }
  )

  /**
   * The workshop's suppliers, a table every reader may open whose every field
   * is ruled to admins and members, beside the payroll, a table only the
   * admin may open — both offered to the MCP tools.
   */
  const refusedSuppliersApp = {
    name: 'atelier',
    auth: MCP_AUTH,
    tables: [
      {
        id: 1,
        name: 'suppliers',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'iban', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'all',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
          fields: [
            { field: 'name', read: ['admin', 'member'] },
            { field: 'iban', read: ['admin', 'member'] },
          ],
        },
      },
      {
        id: 2,
        name: 'payroll',
        fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: ['admin'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
    ],
  } as const

  test(
    'API-TABLES-RECORDS-GET-043: an export of a table its reader may read no field of answers exactly as an export of a table that does not exist, in CSV and in JSON',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the suppliers, whose every field is ruled to admins and members,
      // with Scierie du Hainaut on file, and Lucas, an app viewer
      await startServerWithSchema(refusedSuppliersApp)
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const created = await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Scierie du Hainaut', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // CONTROL: the admin's export carries the supplier
      const asAdmin = await request.get('/api/tables/suppliers/export')
      expect(asAdmin.status()).toBe(200)
      expect(await asAdmin.text()).toContain('Scierie du Hainaut')

      // WHEN: Lucas exports the suppliers, and a table that does not exist
      await signIn(LUCAS)
      for (const query of ['', '?format=json']) {
        const refused = await request.get(`/api/tables/suppliers/export${query}`)
        const unknown = await request.get(`/api/tables/warehouses/export${query}`)

        // THEN: the two answers are the same 404, body for body, and print no supplier
        expect(unknown.status(), query).toBe(404)
        expect(refused.status(), query).toBe(404)
        const body = await refused.text()
        expect(body, query).toBe(await unknown.text())
        expect(body, query).not.toContain('Scierie')
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-044: an MCP list tool over a table its reader may read no field of answers exactly as a tool the server does not have, as does one of a table out of her reach',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      mcpClient,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: the suppliers, whose every field is ruled to admins and members,
      // the payroll, which only the admin opens, MCP on; Lucas,
      // an app viewer, and the admin each hold an API key
      await startServerWithSchema(refusedSuppliersApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedViewer(LUCAS)
      const lucasKey = await createApiKey({ name: 'lucas-mcp' })
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const adminKey = await createApiKey({ name: 'camille-mcp' })
      const created = await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Scierie du Hainaut' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // CONTROL: the admin's list tool returns the supplier
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const asAdmin = await mcpClient.callTool('atelier_suppliers_list', {})
      expect(JSON.stringify(asAdmin)).toContain('Scierie du Hainaut')

      // AND (control): a tool the server does not have answers Lucas as an unknown tool
      await mcpClient.connect('http', asApiKey(lucasKey.key))
      const unknown = answerAsNamed(
        await mcpClient.callToolRaw('atelier_warehouses_list', {}),
        'atelier_warehouses_list'
      )
      expect(unknown.error.code).toBe(-32_601)

      // WHEN: Lucas lists the suppliers, then the payroll, through the MCP tools
      const refused = await mcpClient.callToolRaw('atelier_suppliers_list', {})
      const outOfReach = await mcpClient.callToolRaw('atelier_payroll_list', {})

      // THEN: both calls answer exactly as the unknown tool did, code and
      // message, each under its own name, and name no supplier
      expect(answerAsNamed(refused, 'atelier_suppliers_list')).toEqual(unknown)
      expect(answerAsNamed(outOfReach, 'atelier_payroll_list')).toEqual(unknown)
      expect(JSON.stringify(refused)).not.toContain('Scierie')
    }
  )

  /** The figures an aggregate read answers: the count, and a sum when asked for. */
  type AggregateFigures = {
    readonly aggregations?: { readonly count?: unknown; readonly sum?: unknown }
  }

  /**
   * One aggregate read of a table as the signed-in reader: its status, its
   * count and the sum of `field`, and its raw body.
   */
  const readAggregate = async (
    request: APIRequestContext,
    table: string,
    field?: string
  ): Promise<{
    readonly status: number
    readonly count: number
    readonly sum: number
    readonly body: string
  }> => {
    const query = field === undefined ? '' : `?aggregate=${field}:count,${field}:sum`
    const response = await request.get(`/api/tables/${table}/aggregate${query}`)
    const body = await response.text()
    const figures = (response.status() === 200 ? JSON.parse(body) : {}) as AggregateFigures
    return {
      status: response.status(),
      count: Number(figures.aggregations?.count),
      sum: Number(figures.aggregations?.sum),
      body,
    }
  }

  test(
    'API-TABLES-RECORDS-GET-045: on a scope table, an aggregate agrees with the rows the reader can list — its count and its sums cover the rows a grant admits',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes for Lefèvre, and Lucas, an app viewer granted DV-2026-0142
      await startServerWithSchema(grantedQuotesApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      await seedGrantedQuotes(request, lucas.user.id)

      // CONTROL: the admin's aggregate covers the three quotes
      const asAdmin = await readAggregate(request, 'quotes', 'amount')
      expect(asAdmin.status).toBe(200)
      expect(asAdmin.count).toBe(3)
      expect(asAdmin.sum).toBe(18_450 + 9800 + 12_300)

      // WHEN: Lucas lists the quotes, then reads their count and their total
      await signIn(LUCAS)
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: unknown[]
        pagination?: { total?: number }
      }
      const bare = await readAggregate(request, 'quotes')
      const summed = await readAggregate(request, 'quotes', 'amount')

      // CONTROL: he lists the one quote his grant admits
      expect(listed.pagination?.total ?? listed.records.length).toBe(1)

      // THEN: the count he reads is the count of the rows he lists ...
      expect(bare.status).toBe(200)
      expect(bare.count).toBe(1)
      expect(summed.count).toBe(1)
      // ... and the total covers that row alone
      expect(summed.sum).toBe(18_450)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-046: under field rules, an aggregate agrees with the rows the reader can list — it counts only the rows he may read a field of, and a table he may read no field of answers its aggregate as one that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: Lefèvre's three quotes, whose fields only the admin and the
      // invoicing role read, with Hugo, an app member, granted DV-2026-0142
      // under that role
      await startServerWithSchema(ruledQuotesApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      await seedGrantedQuotes(request, hugo.user.id)

      // CONTROL: the admin counts the three quotes
      expect((await readAggregate(request, 'quotes')).count).toBe(3)

      // WHEN: Hugo lists the quotes, then counts them
      await signIn(HUGO)
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: unknown[]
        pagination?: { total?: number }
      }
      const counted = await readAggregate(request, 'quotes')

      // CONTROL: he lists the one quote he may read a field of
      expect(listed.pagination?.total ?? listed.records.length).toBe(1)

      // THEN: the count he reads is the count of the rows he lists
      expect(counted.status).toBe(200)
      expect(counted.count).toBe(1)

      // GIVEN: the suppliers, whose every field is ruled to admins and members,
      // with one supplier, and Lucas, an app viewer
      await startServerWithSchema(refusedSuppliersApp, { freshDatabase: true })
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const created = await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Scierie du Hainaut' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // CONTROL: the admin counts the supplier
      expect((await readAggregate(request, 'suppliers')).count).toBe(1)

      // WHEN: Lucas, who may read no field of a supplier, counts the suppliers
      await signIn(LUCAS)
      const refused = await readAggregate(request, 'suppliers')
      const unknown = await readAggregate(request, 'warehouses')

      // THEN: the aggregate answers exactly as that of a table that does not exist
      expect(unknown.status).toBe(404)
      expect(refused.status).toBe(404)
      expect(refused.body).toBe(unknown.body)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-047: a reader left with no field of a table by a write-only field and the built-in role defaults reads its aggregate as that of a table that does not exist, while a reader who lists it counts what he lists',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: two incident reports — a write-only reporter's name and a date
      // the built-in defaults keep from a viewer — and one anonymous tip, whose
      // one field is write-only
      await startServerWithSchema({
        name: 'atelier-nord-incidents',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [incidentReportsTable, anonymousTipsTable],
      })
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      for (const [name, receivedOn] of [
        ['Nadia Benali', '2026-10-14'],
        ['Karim Haddad', '2026-10-16'],
      ] as const) {
        const created = await request.post('/api/tables/incident_reports/records', {
          data: { fields: { name, received_on: receivedOn } },
        })
        expect(created.status(), await created.text()).toBe(201)
      }
      const tip = await request.post('/api/tables/anonymous_tips/records', {
        data: { fields: { tip: 'The loading bay door does not lock' } },
      })
      expect(tip.status(), await tip.text()).toBe(201)

      // WHEN: Hugo, a member, who reads the day, lists the reports and counts them
      await signIn(HUGO)
      const listedByHugo = (await (
        await request.get('/api/tables/incident_reports/records')
      ).json()) as { records: unknown[] }
      const countedByHugo = await readAggregate(request, 'incident_reports')

      // THEN: his count is the count of the rows he lists
      expect(listedByHugo.records).toHaveLength(2)
      expect(countedByHugo.status).toBe(200)
      expect(countedByHugo.count).toBe(2)

      // WHEN: Lucas, an app viewer, for whom no field of either table is left,
      // lists the reports, then counts the reports and the tips
      await signIn(LUCAS)
      const listedByLucas = await request.get('/api/tables/incident_reports/records')
      const reports = await readAggregate(request, 'incident_reports')
      const tips = await readAggregate(request, 'anonymous_tips')
      const unknown = await readAggregate(request, 'warehouses')

      // CONTROL: his list answers 404, as a table that does not exist
      expect(listedByLucas.status()).toBe(404)

      // THEN: each aggregate answers exactly as that of a table that does not exist
      expect(unknown.status).toBe(404)
      expect(reports.status).toBe(404)
      expect(reports.body).toBe(unknown.body)
      expect(tips.status).toBe(404)
      expect(tips.body).toBe(unknown.body)
    }
  )
})
