/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { expect401Unauthorized } from '@/specs/fixtures/auth'
import type { AuthResult, ExecuteQueryFn, SignInData, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Soft Delete, Permanent Delete, Cascade Delete & Trash
 */

/**
 * The shapes a record id takes in a URL that name no record: a word, a number
 * with trailing text, a fraction, and an integer past any column's range.
 */
const IDS_THAT_NAME_NO_RECORD = ['abc', '1abc', '1.5', '99999999999999999999'] as const

/** The batch bodies that name one record id, and how to call them. */
const batchCallsNaming = (id: string) =>
  [
    ['batch delete', 'post', '/records/batch/delete', { ids: ['1', id] }],
    ['batch restore', 'post', '/records/batch/restore', { ids: [id] }],
    [
      'batch update',
      'patch',
      '/records/batch',
      { records: [{ id, fields: { title: 'Renamed' } }] },
    ],
  ] as const

/** Every records route that addresses one record by its id, and how to call it. */
const SINGLE_RECORD_ROUTES = [
  ['GET', (id: string) => `/api/tables/notes/records/${id}`],
  ['PATCH', (id: string) => `/api/tables/notes/records/${id}`],
  ['DELETE', (id: string) => `/api/tables/notes/records/${id}`],
  ['POST', (id: string) => `/api/tables/notes/records/${id}/update`],
  ['POST', (id: string) => `/api/tables/notes/records/${id}/delete`],
  ['POST', (id: string) => `/api/tables/notes/records/${id}/restore`],
  ['GET', (id: string) => `/api/tables/notes/records/${id}/history`],
  ['GET', (id: string) => `/api/tables/notes/records/${id}/comments`],
] as const

/** Call one single-record route the way a client would. */
// The trash filter parity cases. Notes are created in this order, so ids are 1..4.
const trashFilterApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'score', type: 'integer' },
        { id: 4, name: 'pinned', type: 'checkbox' },
        { id: 5, name: 'deleted_at', type: 'deleted-at' },
      ],
    },
  ],
} as const

const TRASH_FILTER_NOTES = [
  { title: 'Alpha plan', status: 'draft', score: 3, pinned: true },
  { title: 'Beta brief', status: 'review', score: 7, pinned: false },
  { title: 'Gamma memo', score: 5, pinned: false },
  { title: 'Alpha retro', status: 'done', pinned: true },
] as const

const ALL_TRASH_FILTER_TITLES = ['Alpha plan', 'Alpha retro', 'Beta brief', 'Gamma memo']

type TrashFilterCase = readonly [label: string, filter: Record<string, unknown>, titles: string[]]

const leaf = (field: string, operator: string, value?: unknown): Record<string, unknown> => ({
  and: [value === undefined ? { field, operator } : { field, operator, value }],
})

const TRASH_FILTER_CASES: readonly TrashFilterCase[] = [
  // equals is already applied by the trash: the control inside the table
  ['equals', leaf('status', 'equals', 'review'), ['Beta brief']],
  ['in', leaf('status', 'in', ['draft', 'review']), ['Alpha plan', 'Beta brief']],
  ['notIn', leaf('status', 'notIn', ['draft']), ['Alpha retro', 'Beta brief']],
  ['startsWith', leaf('title', 'startsWith', 'Alpha'), ['Alpha plan', 'Alpha retro']],
  ['endsWith', leaf('title', 'endsWith', 'memo'), ['Gamma memo']],
  ['isEmpty', leaf('status', 'isEmpty'), ['Gamma memo']],
  ['isNotEmpty', leaf('status', 'isNotEmpty'), ['Alpha plan', 'Alpha retro', 'Beta brief']],
  ['isNull', leaf('score', 'isNull'), ['Alpha retro']],
  ['isNotNull', leaf('score', 'isNotNull'), ['Alpha plan', 'Beta brief', 'Gamma memo']],
  ['isTrue', leaf('pinned', 'isTrue'), ['Alpha plan', 'Alpha retro']],
  ['isFalse', leaf('pinned', 'isFalse'), ['Beta brief', 'Gamma memo']],
]

const titlesListed = async (
  request: APIRequestContext,
  listing: 'live' | 'trash' | 'trash-endpoint',
  filter: Record<string, unknown> | undefined
): Promise<string[]> => {
  const path =
    listing === 'trash-endpoint' ? '/api/tables/notes/trash' : '/api/tables/notes/records'
  const params: Record<string, string> = { limit: '100' }
  if (listing === 'trash') params['deleted'] = 'true'
  if (filter !== undefined) params['filter'] = JSON.stringify(filter)
  const response = await request.get(path, { params })
  expect(response.status(), `${listing} ${JSON.stringify(filter)}`).toBe(200)
  const body = (await response.json()) as { records: { fields: { title: string } }[] }
  return body.records.map((record) => record.fields.title).sort()
}

const callRoute = (
  request: APIRequestContext,
  method: (typeof SINGLE_RECORD_ROUTES)[number][0],
  path: string
) => {
  if (method === 'GET') return request.get(path)
  if (method === 'DELETE') return request.delete(path)
  if (method === 'PATCH') return request.patch(path, { data: { title: 'Renamed' } })
  return request.post(path, { form: { title: 'Renamed' } })
}

const notesApp = {
  name: 'team-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
} as const

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: Delete', () => {
  test.describe('Soft Delete Record', () => {
    test(
      'API-TABLES-RECORDS-DELETE-001: should return 204 No Content and soft delete record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'contacts' with record ID=1 and deleted_at field for soft delete
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO contacts (id, email) VALUES (1, 'test@example.com')
        `)

        // WHEN: User deletes record by ID
        const response = await request.delete('/api/tables/1/records/1', {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record still exists but deleted_at is set (soft delete)
        const result = await executeQuery(`SELECT deleted_at FROM contacts WHERE id=1`)
        expect(result.deleted_at).toBeTruthy()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-002: should return 404 Not Found',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Table 'contacts' exists but record ID=9999 does not
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'contacts',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: User attempts to delete non-existent record
        const response = await request.delete('/api/tables/2/records/9999', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-003: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: An unauthenticated user
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 3,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO employees (id, name)
          VALUES (1, 'Alice Cooper')
        `)

        // WHEN: User attempts to delete a record without auth token
        const response = await request.delete('/api/tables/3/records/1')

        // THEN: Returns 401 Unauthorized error
        expect(response.status()).toBe(401)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('message')

        // Verify record remains active (deleted_at is NULL)
        const result = await executeQuery(`SELECT deleted_at FROM employees WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-004: should return 404 for member without delete permission (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A member user without delete permission
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 4,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: {
                delete: ['admin'],
              },
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO employees (id, name)
          VALUES (1, 'Alice Cooper')
        `)

        // WHEN: Member attempts to delete a record
        const response = await request.delete('/api/tables/4/records/1', {})

        // THEN: Returns 404 (S1: anti-enumeration — unauthorized delete)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        // Verify record remains active (deleted_at is NULL)
        const result = await executeQuery(`SELECT deleted_at FROM employees WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-005: should return 404 for viewer with read-only access (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A viewer user with read-only access
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 5,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()

        // Set user role to viewer via direct database update
        await executeQuery(`UPDATE auth.user SET role = 'viewer' WHERE id = $1`, [user.id])

        await executeQuery(`
          INSERT INTO projects (id, name)
          VALUES (1, 'Project Alpha')
        `)

        // WHEN: Viewer attempts to delete a record
        const response = await request.delete('/api/tables/5/records/1', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-006: should return 204 for admin with full access',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: An admin user with full delete permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 7,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // Create record via API
        const createResponse = await request.post('/api/tables/7/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Alice Cooper' } },
        })
        expect(createResponse.status()).toBe(201)
        const createdRecord = await createResponse.json()

        // WHEN: Admin deletes a record
        const response = await request.delete(`/api/tables/7/records/${createdRecord.id}`, {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record is soft deleted (deleted_at is set)
        const result = await executeQuery(
          `SELECT deleted_at FROM employees WHERE id=${createdRecord.id}`
        )
        expect(result.deleted_at).toBeTruthy()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-007: should return 204 for authenticated user with delete permission',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: An authenticated user with delete permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 8,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // Create record via API
        const createResponse = await request.post('/api/tables/8/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Project Alpha', status: 'active' } },
        })
        expect(createResponse.status()).toBe(201)
        const createdRecord = await createResponse.json()

        // WHEN: User deletes a record
        const response = await request.delete(`/api/tables/8/records/${createdRecord.id}`, {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record is soft deleted (deleted_at is set)
        const result = await executeQuery(
          `SELECT deleted_at FROM projects WHERE id=${createdRecord.id}`
        )
        expect(result.deleted_at).toBeTruthy()
      }
    )
  })

  test.describe('Permanent Delete Record', () => {
    test(
      'API-TABLES-RECORDS-DELETE-008: permanently removes record from database with permanent=true',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: A table with a soft-deleted record and an admin user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await executeQuery(
          "INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'To Purge', NOW())"
        )

        // WHEN: Permanent delete request is sent with permanent=true
        const response = await request.delete('/api/tables/1/records/1?permanent=true')

        // THEN: Record is permanently removed from the database
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT COUNT(*) as count FROM tasks WHERE id = 1')
        expect(result.rows[0].count).toBe('0')
      }
    )

    // GUARD: permanent delete is admin-only BY DESIGN, and deliberately not
    // configurable through table `permissions`. `handleDeleteRecord`
    // (`src/presentation/api/tables/record-delete-handlers.ts`) gates `?permanent=true` on
    // `userRole !== 'admin'`, because erasing a row irreversibly is not a grant an app config
    // should be able to widen.
    //
    // The test cannot pass vacuously: the member is GRANTED `delete`, so the ordinary delete gate
    // lets them through. The 404 can therefore only come from the admin-only permanent-delete gate.
    // Its positive control is DELETE-008 directly above, where an admin permanently deletes the
    // same shape of row.
    test(
      'API-TABLES-RECORDS-DELETE-009: denies permanent delete to a non-admin even when granted delete',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table granting soft-delete to members, and a member user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],

              permissions: { delete: ['admin', 'member'] },
            },
          ],
        })
        await createAuthenticatedUser() // member role
        await executeQuery(
          "INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Purgeable', NOW())"
        )

        // WHEN: A member who MAY soft-delete attempts a permanent delete
        const response = await request.delete('/api/tables/1/records/1?permanent=true')

        // THEN: Returns 404 (S1: anti-enumeration). The delete grant would have
        // let this member through, so only the admin gate can produce this.
        expect(response.status()).toBe(404)

        // THEN: The row survives — a 404 with the row erased anyway would mean
        // the denial protected nothing.
        const result = await executeQuery('SELECT COUNT(*) as count FROM tasks WHERE id = 1')
        expect(result.rows[0].count).toBe('1')
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-010: cascades permanent delete to related records if configured',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: Parent and child tables with cascade delete configured
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  onDelete: 'cascade',
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Project Alpha')")
        await executeQuery(
          "INSERT INTO tasks (id, title, project_id) VALUES (1, 'Task 1', 1), (2, 'Task 2', 1)"
        )

        // WHEN: Parent record is permanently deleted
        const response = await request.delete('/api/tables/1/records/1?permanent=true')

        // THEN: Child records are also permanently deleted
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM tasks WHERE project_id = 1'
        )
        expect(result.rows[0].count).toBe('0')
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-011: logs permanent delete operation to activity history',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: A soft-deleted record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await executeQuery(
          "INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'To Purge', NOW())"
        )

        // WHEN: Permanent delete is performed
        await request.delete('/api/tables/1/records/1?permanent=true')

        // THEN: Activity log records the permanent delete
        const logs = await executeQuery(`
          SELECT action FROM system.activity_logs
          WHERE table_name = 'tasks' AND record_id = '1'
          ORDER BY created_at DESC LIMIT 1
        `)
        expect(logs.rows[0].action).toBe('permanent_delete')
      }
    )
  })

  test.describe('Cascade Delete Behavior', () => {
    test(
      'API-TABLES-RECORDS-DELETE-012: soft deletes cascade to child records with onDelete: cascade',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Parent and child tables with onDelete: cascade
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  onDelete: 'cascade',
                },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha')")
        await executeQuery(
          "INSERT INTO tasks (id, title, project_id) VALUES (1, 'Task 1', 1), (2, 'Task 2', 1)"
        )

        // WHEN: Parent record is soft-deleted
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: Child records are also soft-deleted
        expect(response.status()).toBe(204)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows[0].count).toBe('2')
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-013: sets foreign key to NULL with onDelete: set-null',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Parent and child tables with onDelete: set-null
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'categories',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'category_id',
                  type: 'relationship',
                  relatedTable: 'categories',
                  onDelete: 'set-null',
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO categories (id, name) VALUES (1, 'Electronics')")
        await executeQuery("INSERT INTO products (id, name, category_id) VALUES (1, 'Phone', 1)")

        // WHEN: Parent category is soft-deleted
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: Child record's foreign key is set to NULL
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT category_id FROM products WHERE id = 1')
        expect(result.rows[0].category_id).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-014: returns 400 when onDelete: restrict and children exist',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Parent and child tables with onDelete: restrict
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'departments',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
            {
              id: 2,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'department_id',
                  type: 'relationship',
                  relatedTable: 'departments',
                  onDelete: 'restrict',
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO departments (id, name) VALUES (1, 'Engineering')")
        await executeQuery("INSERT INTO employees (id, name, department_id) VALUES (1, 'Alice', 1)")

        // WHEN: Parent record deletion is attempted while children exist
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: Returns 400 because restrict prevents deletion with existing children
        expect(response.status()).toBe(400)
        const data = await response.json()
        // Canonical error envelope has `message` (and optional `code`).
        expect(data.message).toBeDefined()
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-015: cascade operations are atomic (all or nothing)',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Parent with multiple children using cascade delete
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  onDelete: 'cascade',
                },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Big Project')")
        await executeQuery(`
          INSERT INTO tasks (id, title, project_id) VALUES
            (1, 'Task A', 1), (2, 'Task B', 1), (3, 'Task C', 1)
        `)

        // WHEN: Parent is deleted (cascade should be atomic)
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: Either all children are soft-deleted or none (transaction)
        expect(response.status()).toBe(204)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows[0].count).toBe('3')
      }
    )
  })

  test.describe('List Deleted Records (Trash)', () => {
    test(
      'API-TABLES-TRASH-001: should return 200 with only soft-deleted records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with mix of active and deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
        await createAuthenticatedUser()

        await executeQuery(`
          INSERT INTO contacts (id, name) VALUES
          (1, 'Alice'),
          (2, 'Bob'),
          (3, 'Charlie')
        `)
        await executeQuery('UPDATE contacts SET deleted_at = NOW() WHERE id IN (2, 3)')

        // WHEN: User requests trash endpoint
        const response = await request.get('/api/tables/1/trash')

        // THEN: Returns 200 with only deleted records
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.records).toHaveLength(2)

        const deletedIds = data.records.map((r: { id: string }) => r.id).sort()
        expect(deletedIds).toEqual(['2', '3'])

        // THEN: Each record has deleted_at timestamp
        data.records.forEach((record: { fields: { deleted_at: string | null } }) => {
          expect(record.fields.deleted_at).not.toBeNull()
        })

        // THEN: Active records are excluded
        expect(data.records.find((r: { id: number }) => r.id === 1)).toBeUndefined()
      }
    )

    test(
      'API-TABLES-TRASH-002: should return 401 Unauthorized for unauthenticated requests',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema }) => {
        // GIVEN: Table with deleted records and auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        // WHEN: Unauthenticated user requests trash
        const response = await request.get('/api/tables/2/trash')

        // THEN: Returns 401 Unauthorized using the canonical envelope
        expect(response.status()).toBe(401)
        await expect401Unauthorized(response)
      }
    )

    test(
      'API-TABLES-TRASH-003: should return 404 for viewer without read access (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
        // GIVEN: Viewer user with no read permission on table
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: {
                read: ['member', 'admin'], // Viewer excluded
              },
            },
          ],
        })
        await createAuthenticatedViewer()

        await executeQuery(`
          INSERT INTO projects (id, name, deleted_at) VALUES (1, 'Deleted Project', NOW())
        `)

        // WHEN: Viewer attempts to access trash
        const response = await request.get('/api/tables/3/trash', {})

        // THEN: Returns 404 (S1: anti-enumeration — hides existence of restricted table)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-TRASH-004: should support pagination, filters, and sorting',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with multiple deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'notes',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', required: true },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        await executeQuery(`
          INSERT INTO notes (id, title, status, deleted_at) VALUES
          (1, 'Z Note', 'archived', NOW()),
          (2, 'A Note', 'archived', NOW()),
          (3, 'M Note', 'draft', NOW())
        `)

        // WHEN: User requests trash with sorting
        const sortedResponse = await request.get('/api/tables/5/trash', {
          params: {
            sort: 'title:asc',
          },
        })

        // THEN: Records are sorted by title ascending
        expect(sortedResponse.status()).toBe(200)
        const sortedData = await sortedResponse.json()
        expect(sortedData.records).toHaveLength(3)
        expect(sortedData.records[0].fields.title).toBe('A Note')
        expect(sortedData.records[2].fields.title).toBe('Z Note')

        // WHEN: User requests trash with filter
        const filteredResponse = await request.get('/api/tables/5/trash', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: 'archived' }],
            }),
          },
        })

        // THEN: Only archived deleted records are returned
        expect(filteredResponse.status()).toBe(200)
        const filteredData = await filteredResponse.json()
        expect(filteredData.records).toHaveLength(2)
        expect(
          filteredData.records.every(
            (r: { fields: { status: string } }) => r.fields.status === 'archived'
          )
        ).toBe(true)

        // WHEN: User requests trash with pagination
        const paginatedResponse = await request.get('/api/tables/5/trash', {
          params: {
            limit: '2',
            offset: '1',
          },
        })

        // THEN: Pagination is respected
        expect(paginatedResponse.status()).toBe(200)
        const paginatedData = await paginatedResponse.json()
        expect(paginatedData.records).toHaveLength(2)
        expect(paginatedData.pagination.total).toBe(3)
        expect(paginatedData.pagination.limit).toBe(2)
        expect(paginatedData.pagination.offset).toBe(1)
      }
    )
  })

  // ============================================================================
  // View-backed tables: a DELETE answering 204 removes the record
  //
  // A table carrying a view-computed field (`lookup` / `rollup` / `count`) is
  // materialised as a VIEW over its base table, and the delete is an UPDATE of
  // the tombstone through that view. What is asserted is what the next read says,
  // because a 204 over a record that is still there gives nobody any signal.
  // API-TABLES-RECORDS-DELETE-001 above is the plain-table CONTROL.
  //
  // `foreignKey: 'product_id'` is declared EXPLICITLY on the one-to-many below,
  // to isolate these specs from the inference of that key.
  //
  // Dialect-parameterized because the two engines materialise and write through
  // views differently.
  // ============================================================================
  eachDialect('View-backed delete', (dialect) => {
    test(
      'API-TABLES-RECORDS-DELETE-016: should actually soft delete a record on a view-backed table',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A products table made view-backed by a rollup over its movements,
        // holding one product that has already recorded stock movements.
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
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'total_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                  { id: 4, name: 'deleted_at', type: 'deleted-at' },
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

        const created = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(created.status()).toBe(201)
        const productId = (await created.json()).id

        // WHEN: The caller deletes the product
        const deleted = await request.delete(`/api/tables/1/records/${productId}`, {})

        // THEN: The 204 is honest — the record is actually gone afterwards.
        expect(deleted.status()).toBe(204)

        const afterDelete = await request.get(`/api/tables/1/records/${productId}`)
        expect(afterDelete.status()).toBe(404)
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-017: should drop the deleted record from the view-backed list and total',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same view-backed products table holding two products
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
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'total_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                  { id: 4, name: 'deleted_at', type: 'deleted-at' },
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

        const anode = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        await request.post('/api/tables/1/records', { data: { name: 'Copper busbar 2m' } })
        const anodeId = (await anode.json()).id

        // WHEN: One of the two products is deleted
        await request.delete(`/api/tables/1/records/${anodeId}`, {})

        // THEN: The list reflects the deletion. A grid built on this endpoint never renders a row
        // the user was told was removed.
        const list = await request.get('/api/tables/1/records')
        expect(list.status()).toBe(200)

        const data = await list.json()
        expect(data.pagination.total).toBe(1)
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Copper busbar 2m',
        ])
      }
    )

    // ==========================================================================
    // The tombstone, whatever it is called and whether or not it is declared.
    //
    // A 2x2 of plain or view-backed tables against the default `deleted_at` or a custom
    // `archived_at`: DELETE-001 and DELETE-020 are the plain-table controls, DELETE-016/017 the
    // view-backed table that declares `deleted_at` explicitly, DELETE-018 the view-backed table on
    // the platform default and DELETE-019 the view-backed table with a custom name.
    //
    // On a view-backed table the soft delete's UPDATE hits the VIEW and is rewritten by the
    // `INSTEAD OF UPDATE` trigger, so the trigger's SET list must carry the tombstone column even
    // when the table declares no such field.
    //
    // DELETE-018 is the zero-config path every table takes, and the documented platform contract
    // (`docs/architecture/patterns/soft-delete-by-default.md`, "Sovrium tables soft-delete by
    // default") promises it works with nothing declared at all.
    //
    // Each spec below asserts the OBSERVABLE contract — after a successful DELETE the record must
    // not be readable and must not count toward `total` — deliberately saying nothing about which
    // column carries the tombstone, or whether one was declared.
    // ==========================================================================
    test(
      'API-TABLES-RECORDS-DELETE-018: should soft delete on a view-backed table using the default deleted-at',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The DELETE-016 table minus its explicit `deleted_at` field, so
        // soft delete rests entirely on the documented platform default.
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
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'total_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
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

        const anode = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(anode.status()).toBe(201)
        const anodeId = (await anode.json()).id
        await request.post('/api/tables/1/records', { data: { name: 'Copper busbar 2m' } })

        // WHEN: The caller deletes one of the two products
        const deleted = await request.delete(`/api/tables/1/records/${anodeId}`, {})

        // THEN: The 204 is honest. The record no longer reads back and no longer counts toward
        // `total`.
        expect(deleted.status()).toBe(204)

        const afterDelete = await request.get(`/api/tables/1/records/${anodeId}`)
        expect(afterDelete.status()).toBe(404)

        const list = await request.get('/api/tables/1/records')
        const data = await list.json()
        expect(data.pagination.total).toBe(1)
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Copper busbar 2m',
        ])
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-019: should soft delete on a view-backed table with a custom-named deleted-at',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The DELETE-016 table with its tombstone field named
        // `archived_at` instead of `deleted_at` — a naming choice the schema
        // accepts and which DELETE-020 proves is harmless on a plain table.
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
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'total_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                  { id: 4, name: 'archived_at', type: 'deleted-at' },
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

        const anode = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(anode.status()).toBe(201)
        const anodeId = (await anode.json()).id
        await request.post('/api/tables/1/records', { data: { name: 'Copper busbar 2m' } })

        // WHEN: The caller deletes one of the two products
        const deleted = await request.delete(`/api/tables/1/records/${anodeId}`, {})

        // THEN: Deletion is observable whatever the tombstone column is called.
        expect(deleted.status()).toBe(204)

        const afterDelete = await request.get(`/api/tables/1/records/${anodeId}`)
        expect(afterDelete.status()).toBe(404)

        const list = await request.get('/api/tables/1/records')
        const data = await list.json()
        expect(data.pagination.total).toBe(1)
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Copper busbar 2m',
        ])
      }
    )

    test(
      'API-TABLES-RECORDS-DELETE-020: should soft delete on a plain table with a custom-named deleted-at',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The DELETE-019 table with the rollup — and therefore the view —
        // removed. Same custom `archived_at` naming, plain table.
        //
        // POSITIVE CONTROL. It makes DELETE-019 a statement about the VIEW rather than about the
        // field name: the two configs differ only by the computed field. Without this control a red
        // DELETE-019 would be equally consistent with "custom tombstone names are simply
        // unsupported".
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
                  { id: 2, name: 'archived_at', type: 'deleted-at' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const anode = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(anode.status()).toBe(201)
        const anodeId = (await anode.json()).id
        await request.post('/api/tables/1/records', { data: { name: 'Copper busbar 2m' } })

        // WHEN: The caller deletes one of the two products
        const deleted = await request.delete(`/api/tables/1/records/${anodeId}`, {})

        // THEN: The record is gone — the outcome DELETE-019 must also produce
        expect(deleted.status()).toBe(204)

        const afterDelete = await request.get(`/api/tables/1/records/${anodeId}`)
        expect(afterDelete.status()).toBe(404)

        const list = await request.get('/api/tables/1/records')
        const data = await list.json()
        expect(data.pagination.total).toBe(1)
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Copper busbar 2m',
        ])
      }
    )
  })

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (19 sd_NNN tables + 5 child tables for cascade scenarios).
  // Each step hits its own table via /api/tables/N/... and uses a distinct
  // user email (signOut() between fixture calls). @spec tests cover the
  // identical scenarios with their own per-test server.
  // ============================================================================
  test(
    'API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION: developer can complete full soft-delete, permanent-delete, cascade and trash workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      executeQuery,
      request,
      signOut,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedEngineer,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 19 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // SD-DELETE-001: email + deleted_at (soft delete)
              {
                id: 1,
                name: 'sd_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-002: placeholder for 404 check
              {
                id: 2,
                name: 'sd_002',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-003: unauthenticated
              {
                id: 3,
                name: 'sd_003',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-004: member denied (delete=admin)
              {
                id: 4,
                name: 'sd_004',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
                permissions: { delete: ['admin'] },
              },
              // SD-DELETE-005: viewer denied
              {
                id: 5,
                name: 'sd_005',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-006: admin can delete
              {
                id: 6,
                name: 'sd_006',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-007: authenticated user can delete
              {
                id: 7,
                name: 'sd_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-008: permanent delete admin
              {
                id: 8,
                name: 'sd_008',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-009: permanentDelete=admin denied for member
              {
                id: 9,
                name: 'sd_009',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
                // No permissions block: with `delete` unset a member is allowed
                // by default, so the DELETE-009 step's 404 can only come from
                // the admin-only permanent-delete gate.
              },
              // SD-DELETE-010: parent for cascade permanent delete
              {
                id: 10,
                name: 'sd_010',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-010 child: cascade permanent delete
              {
                id: 11,
                name: 'sd_010_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'project_id',
                    type: 'relationship',
                    relatedTable: 'sd_010',
                    onDelete: 'cascade',
                  },
                ],
              },
              // SD-DELETE-011: permanent delete log
              {
                id: 12,
                name: 'sd_011',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-012: parent for soft cascade
              {
                id: 13,
                name: 'sd_012',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-012 child: soft cascade
              {
                id: 14,
                name: 'sd_012_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'project_id',
                    type: 'relationship',
                    relatedTable: 'sd_012',
                    onDelete: 'cascade',
                  },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-013: parent for set-null
              {
                id: 15,
                name: 'sd_013',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-013 child: set-null
              {
                id: 16,
                name: 'sd_013_products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'category_id',
                    type: 'relationship',
                    relatedTable: 'sd_013',
                    onDelete: 'set-null',
                  },
                ],
              },
              // SD-DELETE-014: parent for restrict
              {
                id: 17,
                name: 'sd_014',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-014 child: restrict
              {
                id: 18,
                name: 'sd_014_employees',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'department_id',
                    type: 'relationship',
                    relatedTable: 'sd_014',
                    onDelete: 'restrict',
                  },
                ],
              },
              // SD-DELETE-015: parent for atomic cascade
              {
                id: 19,
                name: 'sd_015',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-DELETE-015 child: atomic cascade
              {
                id: 20,
                name: 'sd_015_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'project_id',
                    type: 'relationship',
                    relatedTable: 'sd_015',
                    onDelete: 'cascade',
                  },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-TRASH-001: composite key id
              {
                id: 21,
                name: 'sd_016',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // SD-TRASH-002: placeholder unauthenticated
              {
                id: 22,
                name: 'sd_017',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SD-TRASH-003: viewer denied read
              {
                id: 23,
                name: 'sd_018',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
                permissions: {
                  read: ['member', 'admin'],
                },
              },
              // SD-TRASH-004: pagination + filter + sort
              {
                id: 24,
                name: 'sd_019',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text', required: true },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
            ],
          },
          // Short rate-limit window so 19+ sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-DELETE-001: return 204 No Content and soft delete record', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table 'sd_001' with record ID=1 and deleted_at field for soft delete
        await createAuthenticatedUser({ email: 'sd-001@example.com' })
        await executeQuery(`
          INSERT INTO sd_001 (id, email) VALUES (1, 'test@example.com')
        `)

        // WHEN: User deletes record by ID
        const response = await request.delete('/api/tables/1/records/1', {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record still exists but deleted_at is set (soft delete)
        const result = await executeQuery(`SELECT deleted_at FROM sd_001 WHERE id=1`)
        expect(result.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-DELETE-002: return 404 Not Found', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table 'sd_002' exists but record ID=9999 does not
        await createAuthenticatedUser({ email: 'sd-002@example.com' })

        // WHEN: User attempts to delete non-existent record
        const response = await request.delete('/api/tables/2/records/9999', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-DELETE-003: return 401 Unauthorized', async () => {
        await signOut().catch(() => {})
        // GIVEN: An unauthenticated user
        await executeQuery(`
          INSERT INTO sd_003 (id, name)
          VALUES (1, 'Alice Cooper')
        `)

        // WHEN: User attempts to delete a record without auth token
        const response = await request.delete('/api/tables/3/records/1')

        // THEN: Returns 401 Unauthorized error
        expect(response.status()).toBe(401)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('message')

        // Verify record remains active (deleted_at is NULL)
        const result = await executeQuery(`SELECT deleted_at FROM sd_003 WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-DELETE-004: return 404 for member without delete permission (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: A member user without delete permission
        await createAuthenticatedUser({ email: 'sd-004@example.com' })
        await executeQuery(`
          INSERT INTO sd_004 (id, name)
          VALUES (1, 'Alice Cooper')
        `)

        // WHEN: Member attempts to delete a record
        const response = await request.delete('/api/tables/4/records/1', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        // Verify record remains active (deleted_at is NULL)
        const result = await executeQuery(`SELECT deleted_at FROM sd_004 WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-DELETE-005: return 404 for viewer with read-only access (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: A viewer user with read-only access
        const { user } = await createAuthenticatedUser({ email: 'sd-005@example.com' })

        // Set user role to viewer via direct database update
        await executeQuery(`UPDATE auth.user SET role = 'viewer' WHERE id = $1`, [user.id])

        await executeQuery(`
          INSERT INTO sd_005 (id, name)
          VALUES (1, 'Project Alpha')
        `)

        // WHEN: Viewer attempts to delete a record
        const response = await request.delete('/api/tables/5/records/1', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-DELETE-006: return 204 for admin with full access', async () => {
        await signOut().catch(() => {})
        // GIVEN: An admin user with full delete permissions
        await createAuthenticatedUser({ email: 'sd-006@example.com' })

        // Create record via API
        const createResponse = await request.post('/api/tables/6/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Alice Cooper' } },
        })
        expect(createResponse.status()).toBe(201)
        const createdRecord = await createResponse.json()

        // WHEN: Admin deletes a record
        const response = await request.delete(`/api/tables/6/records/${createdRecord.id}`, {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record is soft deleted (deleted_at is set)
        const result = await executeQuery(
          `SELECT deleted_at FROM sd_006 WHERE id=${createdRecord.id}`
        )
        expect(result.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-DELETE-007: return 204 for authenticated user with delete permission', async () => {
        await signOut().catch(() => {})
        // GIVEN: An authenticated user with delete permissions
        await createAuthenticatedUser({ email: 'sd-007@example.com' })

        // Create record via API
        const createResponse = await request.post('/api/tables/7/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Project Alpha', status: 'active' } },
        })
        expect(createResponse.status()).toBe(201)
        const createdRecord = await createResponse.json()

        // WHEN: User deletes a record
        const response = await request.delete(`/api/tables/7/records/${createdRecord.id}`, {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // THEN: Record is soft deleted (deleted_at is set)
        const result = await executeQuery(
          `SELECT deleted_at FROM sd_007 WHERE id=${createdRecord.id}`
        )
        expect(result.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-DELETE-008: permanently removes record from database with permanent=...', async () => {
        await signOut().catch(() => {})
        // GIVEN: A table with a soft-deleted record and an admin user
        await createAuthenticatedAdmin({ email: 'sd-008-admin@example.com' })
        await executeQuery(
          "INSERT INTO sd_008 (id, title, deleted_at) VALUES (1, 'To Purge', NOW())"
        )

        // WHEN: Permanent delete request is sent with permanent=true
        const response = await request.delete('/api/tables/8/records/1?permanent=true')

        // THEN: Record is permanently removed from the database
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT COUNT(*) as count FROM sd_008 WHERE id = 1')
        expect(result.rows[0].count).toBe('0')
      })

      await test.step('API-TABLES-RECORDS-DELETE-009: permanent delete is admin-only for non-admin roles (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: A soft-deleted row and a member user.
        //
        // NOTE: this step guards the admin-only permanent-delete gate in
        // `handleDeleteRecord`. Permanent delete is deliberately NOT
        // configurable through table `permissions` — `sd_009` leaves `delete`
        // unset, which allows a member by default, so the 404 below can only
        // come from the admin gate.
        await createAuthenticatedUser({ email: 'sd-009@example.com' }) // member role
        await executeQuery(
          "INSERT INTO sd_009 (id, title, deleted_at) VALUES (1, 'Protected', NOW())"
        )

        // WHEN: A non-admin attempts permanent delete
        const response = await request.delete('/api/tables/9/records/1?permanent=true')

        // THEN: Returns 404 (S1: anti-enumeration)
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-DELETE-010: cascades permanent delete to related records if configured', async () => {
        await signOut().catch(() => {})
        // GIVEN: Parent and child tables with cascade delete configured
        await createAuthenticatedAdmin({ email: 'sd-010-admin@example.com' })
        await executeQuery("INSERT INTO sd_010 (id, name) VALUES (1, 'Project Alpha')")
        await executeQuery(
          "INSERT INTO sd_010_tasks (id, title, project_id) VALUES (1, 'Task 1', 1), (2, 'Task 2', 1)"
        )

        // WHEN: Parent record is permanently deleted
        const response = await request.delete('/api/tables/10/records/1?permanent=true')

        // THEN: Child records are also permanently deleted
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM sd_010_tasks WHERE project_id = 1'
        )
        expect(result.rows[0].count).toBe('0')
      })

      await test.step('API-TABLES-RECORDS-DELETE-011: logs permanent delete operation to activity history', async () => {
        await signOut().catch(() => {})
        // GIVEN: A soft-deleted record
        await createAuthenticatedAdmin({ email: 'sd-011-admin@example.com' })
        await executeQuery(
          "INSERT INTO sd_011 (id, title, deleted_at) VALUES (1, 'To Purge', NOW())"
        )

        // WHEN: Permanent delete is performed
        await request.delete('/api/tables/12/records/1?permanent=true')

        // THEN: Activity log records the permanent delete
        const logs = await executeQuery(`
          SELECT action FROM system.activity_logs
          WHERE table_name = 'sd_011' AND record_id = '1'
          ORDER BY created_at DESC LIMIT 1
        `)
        expect(logs.rows[0].action).toBe('permanent_delete')
      })

      await test.step('API-TABLES-RECORDS-DELETE-012: soft deletes cascade to child records with onDelete: cas...', async () => {
        await signOut().catch(() => {})
        // GIVEN: Parent and child tables with onDelete: cascade
        await createAuthenticatedUser({ email: 'sd-012@example.com' })
        await executeQuery("INSERT INTO sd_012 (id, name) VALUES (1, 'Alpha')")
        await executeQuery(
          "INSERT INTO sd_012_tasks (id, title, project_id) VALUES (1, 'Task 1', 1), (2, 'Task 2', 1)"
        )

        // WHEN: Parent record is soft-deleted
        const response = await request.delete('/api/tables/13/records/1')

        // THEN: Child records are also soft-deleted
        expect(response.status()).toBe(204)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM sd_012_tasks WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows[0].count).toBe('2')
      })

      await test.step('API-TABLES-RECORDS-DELETE-013: sets foreign key to NULL with onDelete: set-null', async () => {
        await signOut().catch(() => {})
        // GIVEN: Parent and child tables with onDelete: set-null
        await createAuthenticatedUser({ email: 'sd-013@example.com' })
        await executeQuery("INSERT INTO sd_013 (id, name) VALUES (1, 'Electronics')")
        await executeQuery(
          "INSERT INTO sd_013_products (id, name, category_id) VALUES (1, 'Phone', 1)"
        )

        // WHEN: Parent category is soft-deleted
        const response = await request.delete('/api/tables/15/records/1')

        // THEN: Child record's foreign key is set to NULL
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT category_id FROM sd_013_products WHERE id = 1')
        expect(result.rows[0].category_id).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-DELETE-014: returns 400 when onDelete: restrict and children exist', async () => {
        await signOut().catch(() => {})
        // GIVEN: Parent and child tables with onDelete: restrict
        await createAuthenticatedUser({ email: 'sd-014@example.com' })
        await executeQuery("INSERT INTO sd_014 (id, name) VALUES (1, 'Engineering')")
        await executeQuery(
          "INSERT INTO sd_014_employees (id, name, department_id) VALUES (1, 'Alice', 1)"
        )

        // WHEN: Parent record deletion is attempted while children exist
        const response = await request.delete('/api/tables/17/records/1')

        // THEN: Returns 400 because restrict prevents deletion with existing children
        expect(response.status()).toBe(400)
        const data = await response.json()
        // Canonical error envelope has `message` (and optional `code`).
        expect(data.message).toBeDefined()
      })

      await test.step('API-TABLES-RECORDS-DELETE-015: cascade operations are atomic (all or nothing)', async () => {
        await signOut().catch(() => {})
        // GIVEN: Parent with multiple children using cascade delete
        await createAuthenticatedUser({ email: 'sd-015@example.com' })
        await executeQuery("INSERT INTO sd_015 (id, name) VALUES (1, 'Big Project')")
        await executeQuery(`
          INSERT INTO sd_015_tasks (id, title, project_id) VALUES
            (1, 'Task A', 1), (2, 'Task B', 1), (3, 'Task C', 1)
        `)

        // WHEN: Parent is deleted (cascade should be atomic)
        const response = await request.delete('/api/tables/19/records/1')

        // THEN: Either all children are soft-deleted or none (transaction)
        expect(response.status()).toBe(204)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM sd_015_tasks WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows[0].count).toBe('3')
      })

      await test.step('API-TABLES-TRASH-001: return 200 with only soft-deleted records', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with mix of active and deleted records
        await createAuthenticatedUser({ email: 'sd-t-001@example.com' })

        await executeQuery(`
          INSERT INTO sd_016 (id, name) VALUES
          (1, 'Alice'),
          (2, 'Bob'),
          (3, 'Charlie')
        `)
        await executeQuery('UPDATE sd_016 SET deleted_at = NOW() WHERE id IN (2, 3)')

        // WHEN: User requests trash endpoint
        const response = await request.get('/api/tables/21/trash')

        // THEN: Returns 200 with only deleted records
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.records).toHaveLength(2)

        const deletedIds = data.records.map((r: { id: string }) => r.id).sort()
        expect(deletedIds).toEqual(['2', '3'])

        // THEN: Each record has deleted_at timestamp
        data.records.forEach((record: { fields: { deleted_at: string | null } }) => {
          expect(record.fields.deleted_at).not.toBeNull()
        })

        // THEN: Active records are excluded
        expect(data.records.find((r: { id: number }) => r.id === 1)).toBeUndefined()
      })

      await test.step('API-TABLES-TRASH-002: return 401 Unauthorized for unauthenticated requests', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with deleted records and auth enabled

        // WHEN: Unauthenticated user requests trash
        const response = await request.get('/api/tables/22/trash')

        // THEN: Returns 401 Unauthorized using the canonical envelope
        expect(response.status()).toBe(401)
        await expect401Unauthorized(response)
      })

      await test.step('API-TABLES-TRASH-003: return 404 for viewer without read access (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: Viewer user with no read permission on table
        await createAuthenticatedViewer({ email: 'sd-t-003-viewer@example.com' })

        await executeQuery(`
          INSERT INTO sd_018 (id, name, deleted_at) VALUES (1, 'Deleted Project', NOW())
        `)

        // WHEN: Viewer attempts to access trash
        const response = await request.get('/api/tables/23/trash', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-TRASH-004: support pagination, filters, and sorting', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with multiple deleted records
        await createAuthenticatedUser({ email: 'sd-t-004@example.com' })

        await executeQuery(`
          INSERT INTO sd_019 (id, title, status, deleted_at) VALUES
          (1, 'Z Note', 'archived', NOW()),
          (2, 'A Note', 'archived', NOW()),
          (3, 'M Note', 'draft', NOW())
        `)

        // WHEN: User requests trash with sorting
        const sortedResponse = await request.get('/api/tables/24/trash', {
          params: {
            sort: 'title:asc',
          },
        })

        // THEN: Records are sorted by title ascending
        expect(sortedResponse.status()).toBe(200)
        const sortedData = await sortedResponse.json()
        expect(sortedData.records).toHaveLength(3)
        expect(sortedData.records[0].fields.title).toBe('A Note')
        expect(sortedData.records[2].fields.title).toBe('Z Note')

        // WHEN: User requests trash with filter
        const filteredResponse = await request.get('/api/tables/24/trash', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: 'archived' }],
            }),
          },
        })

        // THEN: Only archived deleted records are returned
        expect(filteredResponse.status()).toBe(200)
        const filteredData = await filteredResponse.json()
        expect(filteredData.records).toHaveLength(2)
        expect(
          filteredData.records.every(
            (r: { fields: { status: string } }) => r.fields.status === 'archived'
          )
        ).toBe(true)

        // WHEN: User requests trash with pagination
        const paginatedResponse = await request.get('/api/tables/24/trash', {
          params: {
            limit: '2',
            offset: '1',
          },
        })

        // THEN: Pagination is respected
        expect(paginatedResponse.status()).toBe(200)
        const paginatedData = await paginatedResponse.json()
        expect(paginatedData.records).toHaveLength(2)
        expect(paginatedData.pagination.total).toBe(3)
        expect(paginatedData.pagination.limit).toBe(2)
        expect(paginatedData.pagination.offset).toBe(1)
      })

      // ── Story 1: developer deletes a record from a view-backed table and it stays deleted

      {
        /** Seed two records into `tableId` and delete the first; report status. */
        const deleteFirstOfTwo = async (tableId: number) => {
          const first = await request.post(`/api/tables/${tableId}/records`, {
            data: { name: 'Zinc anode 50g' },
          })
          expect(first.status()).toBe(201)
          const firstId = (await first.json()).id
          await request.post(`/api/tables/${tableId}/records`, {
            data: { name: 'Copper busbar 2m' },
          })

          const deleted = await request.delete(`/api/tables/${tableId}/records/${firstId}`, {})
          expect(deleted.status()).toBe(204)

          const afterDelete = await request.get(`/api/tables/${tableId}/records/${firstId}`)
          expect(afterDelete.status()).toBe(404)

          const list = await request.get(`/api/tables/${tableId}/records`)
          const data = await list.json()
          expect(data.pagination.total).toBe(1)
          expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
            'Copper busbar 2m',
          ])
        }

        for (const dialect of ['postgres', 'sqlite'] as const) {
          const { anodeId } =
            await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-VIEW-BACKED-REGRESSION: developer deletes a record from a view-backed table and it stays deleted', async () => {
              // GIVEN: One boot carrying all four delete shapes — the explicit
              // `deleted_at` view-backed table (016/017), the same table on the
              // platform default (018), the same table with a custom tombstone name
              // (019), and the plain-table control for that name (020).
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
                          foreignKey: 'product_id',
                        },
                        {
                          id: 3,
                          name: 'total_moved',
                          type: 'rollup',
                          relationshipField: 'movements',
                          relatedField: 'units',
                          aggregation: 'sum',
                        },
                        { id: 4, name: 'deleted_at', type: 'deleted-at' },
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
                    // DELETE-018: view-backed, no tombstone field declared at all
                    {
                      id: 3,
                      name: 'vb_default',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'moves',
                          type: 'relationship',
                          relatedTable: 'vb_movements',
                          relationType: 'one-to-many',
                          foreignKey: 'vb_default_id',
                        },
                        {
                          id: 3,
                          name: 'total_moved',
                          type: 'rollup',
                          relationshipField: 'moves',
                          relatedField: 'units',
                          aggregation: 'sum',
                        },
                      ],
                    },
                    // DELETE-019: view-backed, tombstone named `archived_at`
                    {
                      id: 4,
                      name: 'vb_custom',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'moves',
                          type: 'relationship',
                          relatedTable: 'vb_movements',
                          relationType: 'one-to-many',
                          foreignKey: 'vb_custom_id',
                        },
                        {
                          id: 3,
                          name: 'total_moved',
                          type: 'rollup',
                          relationshipField: 'moves',
                          relatedField: 'units',
                          aggregation: 'sum',
                        },
                        { id: 4, name: 'archived_at', type: 'deleted-at' },
                      ],
                    },
                    // DELETE-020: plain table, same custom tombstone name (control)
                    {
                      id: 5,
                      name: 'plain_custom',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        { id: 2, name: 'archived_at', type: 'deleted-at' },
                      ],
                    },
                    {
                      id: 6,
                      name: 'vb_movements',
                      fields: [
                        { id: 1, name: 'units', type: 'integer', required: true },
                        {
                          id: 2,
                          name: 'vb_default_id',
                          type: 'relationship',
                          relatedTable: 'vb_default',
                          relationType: 'many-to-one',
                        },
                        {
                          id: 3,
                          name: 'vb_custom_id',
                          type: 'relationship',
                          relatedTable: 'vb_custom',
                          relationType: 'many-to-one',
                        },
                      ],
                    },
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()
              const anode = await request.post('/api/tables/1/records', {
                data: { name: 'Zinc anode 50g' },
              })
              await request.post('/api/tables/1/records', { data: { name: 'Copper busbar 2m' } })
              const anodeId = (await anode.json()).id
              return { anodeId }
            })

          await test.step('API-TABLES-RECORDS-DELETE-016: the record is gone after a 204', async () => {
            const deleted = await request.delete(`/api/tables/1/records/${anodeId}`, {})
            expect(deleted.status()).toBe(204)

            const afterDelete = await request.get(`/api/tables/1/records/${anodeId}`)
            expect(afterDelete.status()).toBe(404)
          })

          await test.step('API-TABLES-RECORDS-DELETE-017: the list and total drop the deleted record', async () => {
            const list = await request.get('/api/tables/1/records')
            const data = await list.json()

            expect(data.pagination.total).toBe(1)
            expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
              'Copper busbar 2m',
            ])
          })

          await test.step('API-TABLES-RECORDS-DELETE-020: plain table with a custom tombstone name (control)', async () => {
            await deleteFirstOfTwo(5)
          })

          await test.step('API-TABLES-RECORDS-DELETE-018: view-backed table on the default deleted-at', async () => {
            await deleteFirstOfTwo(3)
          })

          await test.step('API-TABLES-RECORDS-DELETE-019: view-backed table with a custom tombstone name', async () => {
            await deleteFirstOfTwo(4)
          })
        }
      }

      // ── Story 2: a caller probing record ids learns nothing from their shape, on either engine

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-2: a caller probing record ids learns nothing from their shape, on either engine', async () => {
            await startServerWithSchema(notesApp, { freshDatabase: true, databaseEngine: dialect })
            await createAuthenticatedAdmin()
            await request.post('/api/tables/notes/records', { data: { title: 'Quarterly review' } })
          })

          await test.step('API-TABLES-RECORDS-DELETE-021: a non-numeric id answers 404 on every records route', async () => {
            for (const id of IDS_THAT_NAME_NO_RECORD) {
              for (const [method, path] of SINGLE_RECORD_ROUTES) {
                const response = await callRoute(request, method, path(id))
                expect(response.status(), `${method} ${path(id)}`).toBe(404)
              }
            }
          })
        }
      }

      // ── Story 3: an operator empties the trash by filter, and gets the rows the live listing would have given, on either engine

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-3: an operator empties the trash by filter, and gets the rows the live listing would have given, on either engine', async () => {
            await startServerWithSchema(trashFilterApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin()
            for (const fields of TRASH_FILTER_NOTES) {
              await request.post('/api/tables/notes/records', { data: fields })
            }
            for (let id = 1; id <= TRASH_FILTER_NOTES.length; id++) {
              await request.delete(`/api/tables/notes/records/${id}`)
            }
          })

          await test.step('API-TABLES-TRASH-005: the trash applies every filter operator the live listing applies', async () => {
            for (const [label, filter, titles] of TRASH_FILTER_CASES) {
              expect(await titlesListed(request, 'trash', filter), label).toEqual(titles)
              expect(await titlesListed(request, 'trash-endpoint', filter), label).toEqual(titles)
            }
          })
        }
      }

      // ── Story 4: only an admin-equivalent role erases a lease document for good, by permanent delete or by purge

      {
        await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-4: only an admin-equivalent role erases a lease document for good, by permanent delete or by purge', async () => {
          await startServerWithSchema(leaseOfficeApp, { freshDatabase: true })
        })

        await test.step('API-TABLES-RECORDS-DELETE-022: a member granted delete cannot purge, and the record and its file survive', async () => {
          await createAuthenticatedMember({ email: 'maya.costa@lease.example' })
          const lease = await fileScannedDocument(
            request,
            'Bail rue Mercière 2026',
            'bail-merciere.pdf'
          )
          const purged = await request.delete(
            `/api/tables/documents/records/${lease.id}?purge=true`
          )
          expect(purged.status()).toBe(404)
          const rows = await executeQuery(
            `SELECT title FROM documents WHERE id = ${lease.id} AND deleted_at IS NULL`
          )
          expect(rows.rows).toEqual([{ title: 'Bail rue Mercière 2026' }])
          expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-DELETE-023: the top custom role permanently deletes and purges', async () => {
          await createAuthenticatedEngineer({ email: 'karim.haddad@lease.example' })
          const expired = await fileScannedDocument(
            request,
            'Bail quai Pierre Scize 2019',
            'bail-2019.pdf'
          )
          const duplicate = await fileScannedDocument(
            request,
            'Bail quai Pierre Scize (copie)',
            'copie.pdf'
          )
          expect(
            (
              await request.delete(`/api/tables/documents/records/${expired.id}?permanent=true`)
            ).status()
          ).toBe(200)
          expect(
            (
              await request.delete(`/api/tables/documents/records/${duplicate.id}?purge=true`)
            ).status()
          ).toBe(200)
          const rows = await executeQuery(
            `SELECT id FROM documents WHERE id IN (${expired.id}, ${duplicate.id})`
          )
          expect(rows.rows).toEqual([])
          expect((await request.get(`/api/buckets/system/files/${duplicate.key}`)).status()).toBe(
            404
          )
        })

        await test.step('API-TABLES-RECORDS-DELETE-024: a lower custom role is refused both, the built-in admin keeps both', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'lea.perrin@lease.example',
            password: 'Lease-Pass-2026!',
            name: 'Léa Perrin',
          })
          await executeQuery(`UPDATE auth.user SET role = 'clerk' WHERE id = $1`, [user.id])
          await signIn({ email: 'lea.perrin@lease.example', password: 'Lease-Pass-2026!' })
          const kept = await fileScannedDocument(
            request,
            'Bail cours Lafayette 2024',
            'lafayette.pdf'
          )
          const alsoKept = await fileScannedDocument(
            request,
            'Avenant cours Lafayette',
            'avenant.pdf'
          )
          expect(
            (
              await request.delete(`/api/tables/documents/records/${kept.id}?permanent=true`)
            ).status()
          ).toBe(404)
          expect(
            (
              await request.delete(`/api/tables/documents/records/${alsoKept.id}?purge=true`)
            ).status()
          ).toBe(404)
          expect((await request.get(`/api/buckets/system/files/${alsoKept.key}`)).status()).toBe(
            200
          )
          await createAuthenticatedAdmin({ email: 'ines.morel@lease.example' })
          expect(
            (
              await request.delete(`/api/tables/documents/records/${kept.id}?permanent=true`)
            ).status()
          ).toBe(200)
          expect(
            (
              await request.delete(`/api/tables/documents/records/${alsoKept.id}?purge=true`)
            ).status()
          ).toBe(200)
          expect((await request.get(`/api/buckets/system/files/${alsoKept.key}`)).status()).toBe(
            404
          )
        })

        await test.step('API-TABLES-RECORDS-DELETE-029: a purge of a trashed record removes the record and its file', async () => {
          const lease = await fileScannedDocument(
            request,
            'Bail rue Mercière (annulé)',
            'bail-annule.pdf'
          )
          expect((await request.delete(`/api/tables/documents/records/${lease.id}`)).status()).toBe(
            204
          )
          expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(200)
          const purged = await request.delete(
            `/api/tables/documents/records/${lease.id}?purge=true`
          )
          expect(purged.status(), await purged.text()).toBe(200)
          expect(
            (await executeQuery(`SELECT id FROM documents WHERE id = ${lease.id}`)).rows
          ).toEqual([])
          expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(404)
        })
      }

      // ── Story 5: an outranked built-in admin still deletes for good

      {
        await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-5: an outranked built-in admin still deletes for good', async () => {
          await startServerWithSchema(heldArchiveApp, { freshDatabase: true })
          await executeQuery(ARCHIVE_ROWS)
          await signInAsArchiveRole(
            { executeQuery, signIn, createAuthenticatedUser },
            'admin',
            'ines@archive.example'
          )
        })

        await test.step('API-TABLES-RECORDS-DELETE-025: the built-in admin permanently deletes and purges', async () => {
          expect(
            (await request.delete('/api/tables/documents/records/100?permanent=true')).status()
          ).toBe(200)
          expect(
            (await request.delete('/api/tables/documents/records/101?purge=true')).status()
          ).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-DELETE-027: a record still linked from a legal hold answers 409 naming legal_holds and survives', async () => {
          await executeQuery(
            "INSERT INTO documents (id, title) VALUES (100, 'Bail rue Mercière 2019'), (101, 'Bail rue Mercière (copie)')"
          )
          await executeQuery(
            "INSERT INTO legal_holds (id, reason, document) VALUES (1, 'Contentieux bailleur 2026', 100)"
          )
          await expectHeldLeaseRefused(request, executeQuery)
        })
      }

      // ── Story 6: the top custom role deletes for good and a role below admin does not

      {
        const fixtures = { executeQuery, signIn, createAuthenticatedUser }

        await test.step('API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-6: the top custom role deletes for good and a role below admin does not', async () => {
          await startServerWithSchema(outrankedAdminArchiveApp, { freshDatabase: true })
          await executeQuery(ARCHIVE_ROWS)
        })

        await test.step('API-TABLES-RECORDS-DELETE-026: the supervisor is refused, the director admitted', async () => {
          await signInAsArchiveRole(fixtures, 'supervisor', 'sam@archive.example')
          expect(
            (await request.delete('/api/tables/documents/records/100?permanent=true')).status()
          ).toBe(404)
          expect(
            (await request.delete('/api/tables/documents/records/101?purge=true')).status()
          ).toBe(404)
          await signInAsArchiveRole(fixtures, 'director', 'dana@archive.example')
          expect(
            (await request.delete('/api/tables/documents/records/100?permanent=true')).status()
          ).toBe(200)
          expect(
            (await request.delete('/api/tables/documents/records/101?purge=true')).status()
          ).toBe(200)
        })
      }

      // ── Story 7: a purge takes the files only with the row

      {
        await test.step('API-TABLES-RECORDS-DELETE-028: a purge refused by a legal hold keeps the record and its file', async () => {
          await startServerWithSchema(heldLeaseOfficeApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'ines.marchal@lease.example' })
          const held = await fileScannedDocument(request, 'Bail rue Mercière 2019', 'bail-2019.pdf')
          const free = await fileScannedDocument(request, 'Bail quai Saint-Vincent', 'bail-qsv.pdf')
          await executeQuery(
            `INSERT INTO legal_holds (id, reason, document) VALUES (1, 'Contentieux bailleur 2026', ${held.id})`
          )
          const purged = await request.delete(`/api/tables/documents/records/${held.id}?purge=true`)
          expect(purged.status(), await purged.text()).toBe(409)
          expect((await purged.json()).message).toContain('legal_holds')
          expect((await request.get(`/api/buckets/system/files/${held.key}`)).status()).toBe(200)
          const freed = await request.delete(`/api/tables/documents/records/${free.id}?purge=true`)
          expect(freed.status(), await freed.text()).toBe(200)
          expect((await request.get(`/api/buckets/system/files/${free.key}`)).status()).toBe(404)
        })
      }

      // ── Story 8: a record leaves through the trash with one delete event

      {
        await test.step('API-TABLES-RECORDS-DELETE-030: a purge of a trashed record fires no second delete event', async () => {
          await startServerWithSchema(noticeBoardApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'margaux.leroy@bulletin.example' })
          await expectOneDeleteEventPerNotice(request, executeQuery)
        })
      }

      // ── Story 9: a menu and a recipe go for good, and end their links

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step(`API-TABLES-RECORDS-DELETE-031: a record tied to several others is deleted for good, on ${dialect}`, async () => {
            await startServerWithSchema(menusAndRecipesApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin({ email: 'odile.farrant@canteen.example' })
            const add = async (table: string, fields: Readonly<Record<string, unknown>>) => {
              const answer = await request.post(`/api/tables/${table}/records`, {
                data: { fields },
              })
              expect(answer.status(), await answer.text()).toBe(201)
              return String(((await answer.json()) as { readonly id: string }).id)
            }
            const recipes = [
              await add('recipes', { title: 'Leek tart' }),
              await add('recipes', { title: 'Plum cake' }),
            ]
            const summer = await add('menus', { title: 'Summer', recipes })
            const winter = await add('menus', { title: 'Winter', recipes })
            for (const path of [`menus/records/${summer}`, `recipes/records/${recipes[0]}`]) {
              const gone = await request.delete(`/api/tables/${path}?permanent=true`)
              expect(gone.ok(), await gone.text()).toBe(true)
              expect((await request.get(`/api/tables/${path}`)).status()).toBe(404)
            }
            const { fields } = (await (
              await request.get(`/api/tables/menus/records/${winter}`)
            ).json()) as {
              readonly fields: { readonly recipes: readonly (string | { readonly id: string })[] }
            }
            expect(
              fields.recipes.map((tied) => String(typeof tied === 'object' ? tied.id : tied))
            ).toEqual([recipes[1]])
          })
        }
      }
    }
  )

  // A records route answers an id that names no record with 404, whatever the id
  // looks like — the anti-enumeration rule. PostgreSQL would refuse to cast a non-numeric id to the
  // integer key, where SQLite looks the row up and finds none, so both engines are asked.
  eachDialect('API-TABLES-RECORDS-DELETE-NON-NUMERIC-ID', (dialect) => {
    test(
      'API-TABLES-RECORDS-DELETE-021: every records route answers 404 to an id that is not a record key — a word, trailing text, a fraction, an out-of-range integer',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: an admin and one note, which the admin can read
        await startServerWithSchema(notesApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        const created = await request.post('/api/tables/notes/records', {
          data: { title: 'Quarterly review' },
        })
        expect(created.status()).toBe(201)
        expect((await request.get('/api/tables/notes/records/1')).status()).toBe(200)

        // WHEN: each single-record route is called with an id that names no record
        // THEN: each answers 404, exactly as for a key no record holds
        for (const id of IDS_THAT_NAME_NO_RECORD) {
          for (const [method, path] of SINGLE_RECORD_ROUTES) {
            const response = await callRoute(request, method, path(id))
            expect(response.status(), `${method} ${path(id)}`).toBe(404)
          }
        }

        // AND: a batch body naming such an id is answered exactly as one naming a
        // missing id
        for (const [label, method, path, data] of batchCallsNaming('999999')) {
          const missing = await request[method](`/api/tables/notes${path}`, { data })
          for (const id of IDS_THAT_NAME_NO_RECORD) {
            const call = batchCallsNaming(id).find(([name]) => name === label)!
            const response = await request[method](`/api/tables/notes${path}`, { data: call[3] })
            expect(response.status(), `${label} naming ${id}`).toBe(missing.status())
          }
        }

        // AND: the note itself is untouched
        const note = await request.get('/api/tables/notes/records/1')
        expect(((await note.json()) as { fields: { title: string } }).fields.title).toBe(
          'Quarterly review'
        )
      }
    )
  })

  // The trash listing (`?deleted=true`, and `GET /trash`) reads the same `filter`
  // parameter as the live listing, and applies every one of its terms, `or` groups included. Each
  // case below is asked of the live listing first — that answer is the control — and then of the
  // trash, which must answer the same rows once they are all deleted.
  eachDialect('API-TABLES-TRASH-FILTER-PARITY', (dialect) => {
    test(
      'API-TABLES-TRASH-005: the trash listing applies every filter the live listing applies — in, notIn, startsWith, endsWith, isEmpty, isNotEmpty, isNull, isNotNull, isTrue and isFalse',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: four notes with a title, a status (one left empty), a score and a pin
        await startServerWithSchema(trashFilterApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        for (const fields of TRASH_FILTER_NOTES) {
          const created = await request.post('/api/tables/notes/records', { data: fields })
          expect(created.status()).toBe(201)
        }

        // WHEN: each filter is asked of the live listing (the control)
        // THEN: the live listing answers exactly the expected notes
        for (const [label, filter, expected] of TRASH_FILTER_CASES) {
          expect(await titlesListed(request, 'live', filter), `live ${label}`).toEqual(expected)
        }

        // WHEN: every note is deleted, and each filter is asked of the trash
        for (let id = 1; id <= TRASH_FILTER_NOTES.length; id++) {
          expect((await request.delete(`/api/tables/notes/records/${id}`)).status()).toBe(204)
        }
        expect(await titlesListed(request, 'trash', undefined)).toEqual(ALL_TRASH_FILTER_TITLES)

        // THEN: the trash answers the same notes as the live listing did, on
        // both of its spellings — never the rows a skipped term let through
        const expected = Object.fromEntries(
          TRASH_FILTER_CASES.map(([label, , titles]) => [label, titles])
        )
        const answeredBy = async (listing: 'trash' | 'trash-endpoint') =>
          Object.fromEntries(
            await Promise.all(
              TRASH_FILTER_CASES.map(
                async ([label, filter]) =>
                  [label, await titlesListed(request, listing, filter)] as const
              )
            )
          )
        expect(await answeredBy('trash'), '?deleted=true').toEqual(expected)
        expect(await answeredBy('trash-endpoint'), 'GET /trash').toEqual(expected)
      }
    )
  })
})

/**
 * A lease office whose documents carry a scanned file. `engineer` (level 80)
 * is the app's top custom role, so it is admin-equivalent; `clerk` (level 40)
 * is an ordinary custom role. Both, and the built-in `member`, are granted
 * `delete`, so a refusal of an irreversible delete below can only come from
 * the gate that reserves it, never from the ordinary delete grant.
 */
const leaseOfficeApp = {
  name: 'lease-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'clerk', level: 40 },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'scan', type: 'single-attachment' as const },
      ],
      permissions: {
        read: ['admin', 'engineer', 'clerk', 'member'] as readonly string[],
        create: ['admin', 'engineer', 'clerk', 'member'] as readonly string[],
        delete: ['admin', 'engineer', 'clerk', 'member'] as readonly string[],
      },
    },
  ],
} as const

/** Upload a scanned file and file a document carrying it; returns the record id and file key. */
async function fileScannedDocument(request: APIRequestContext, title: string, fileName: string) {
  const uploaded = await request.post('/api/buckets/system/files', {
    multipart: {
      file: {
        name: fileName,
        mimeType: 'application/pdf',
        buffer: Buffer.from(`scan of ${title}`),
      },
    },
  })
  expect(uploaded.status()).toBe(201)
  const { key } = (await uploaded.json()) as { key: string }
  const created = await request.post('/api/tables/documents/records', {
    data: { title, scan: key },
  })
  expect(created.status()).toBe(201)
  return { id: String((await created.json()).id), key }
}

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: an irreversible delete is an admin-equivalent role’s', () => {
  test(
    'API-TABLES-RECORDS-DELETE-022: a member granted delete who purges a record is answered as for a missing record, and the record and its file survive',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya, a member granted delete, who filed two lease documents,
      // the first with a scanned file
      await startServerWithSchema(leaseOfficeApp)
      await createAuthenticatedMember({ email: 'maya.costa@lease.example' })
      const lease = await fileScannedDocument(
        request,
        'Bail rue Mercière 2026',
        'bail-merciere.pdf'
      )
      const receipt = await request.post('/api/tables/documents/records', {
        data: { title: 'Quittance de mars' },
      })
      const receiptId = String((await receipt.json()).id)

      // AND (control): her delete grant is real — she soft-deletes the receipt
      expect((await request.delete(`/api/tables/documents/records/${receiptId}`)).status()).toBe(
        204
      )

      // AND (control): the scan is stored before the purge is attempted
      expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(200)

      // WHEN: she purges the lease
      const purged = await request.delete(`/api/tables/documents/records/${lease.id}?purge=true`)

      // THEN: she is answered as for a record that does not exist
      expect(purged.status()).toBe(404)
      expect(await purged.json()).toEqual({
        success: false,
        error: 'Not Found',
        message: 'Resource not found',
        code: 'NOT_FOUND',
      })

      // AND: the lease is still on disk, live, and its scan is still stored
      const rows = await executeQuery(
        `SELECT title FROM documents WHERE id = ${lease.id} AND deleted_at IS NULL`
      )
      expect(rows.rows).toEqual([{ title: 'Bail rue Mercière 2026' }])
      expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(200)
    }
  )

  test(
    'API-TABLES-RECORDS-DELETE-023: the app’s top custom role permanently deletes and purges a record as the built-in admin does',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: Karim, who holds `engineer`, the app's top custom role, and two
      // lease documents he filed, each with a scanned file
      await startServerWithSchema(leaseOfficeApp)
      await createAuthenticatedEngineer({ email: 'karim.haddad@lease.example' })
      const expired = await fileScannedDocument(
        request,
        'Bail quai Pierre Scize 2019',
        'bail-2019.pdf'
      )
      const duplicate = await fileScannedDocument(
        request,
        'Bail quai Pierre Scize (copie)',
        'copie.pdf'
      )

      // WHEN: he permanently deletes the first and purges the second
      const permanent = await request.delete(
        `/api/tables/documents/records/${expired.id}?permanent=true`
      )
      const purged = await request.delete(
        `/api/tables/documents/records/${duplicate.id}?purge=true`
      )

      // THEN: both are accepted
      expect(permanent.status()).toBe(200)
      expect(purged.status()).toBe(200)

      // AND: neither row is left, trashed or not, and the purged scan is gone
      const rows = await executeQuery(
        `SELECT id FROM documents WHERE id IN (${expired.id}, ${duplicate.id})`
      )
      expect(rows.rows).toEqual([])
      expect((await request.get(`/api/buckets/system/files/${duplicate.key}`)).status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-DELETE-024: a custom role below the top is refused a permanent delete and a purge, while the built-in admin keeps both',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signIn,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Léa, a clerk granted delete, and Inès, the built-in admin, in
      // an app whose top custom role is `engineer`
      await startServerWithSchema(leaseOfficeApp)
      const { user } = await createAuthenticatedUser({
        email: 'lea.perrin@lease.example',
        password: 'Lease-Pass-2026!',
        name: 'Léa Perrin',
      })
      await executeQuery(`UPDATE auth.user SET role = 'clerk' WHERE id = $1`, [user.id])
      await signIn({ email: 'lea.perrin@lease.example', password: 'Lease-Pass-2026!' })
      const kept = await fileScannedDocument(request, 'Bail cours Lafayette 2024', 'lafayette.pdf')
      const alsoKept = await fileScannedDocument(request, 'Avenant cours Lafayette', 'avenant.pdf')

      // WHEN: Léa tries to permanently delete one and purge the other
      const clerkPermanent = await request.delete(
        `/api/tables/documents/records/${kept.id}?permanent=true`
      )
      const clerkPurge = await request.delete(
        `/api/tables/documents/records/${alsoKept.id}?purge=true`
      )

      // THEN: both answer as for a missing record, and both documents and
      // both scans survive
      expect(clerkPermanent.status()).toBe(404)
      expect(clerkPurge.status()).toBe(404)
      const survivors = await executeQuery(
        `SELECT id FROM documents WHERE deleted_at IS NULL ORDER BY id`
      )
      expect(survivors.rows.map((r) => String(r.id))).toEqual([kept.id, alsoKept.id])
      expect((await request.get(`/api/buckets/system/files/${alsoKept.key}`)).status()).toBe(200)

      // WHEN: Inès, the built-in admin, permanently deletes one and purges the other
      await createAuthenticatedAdmin({ email: 'ines.morel@lease.example' })
      const adminPermanent = await request.delete(
        `/api/tables/documents/records/${kept.id}?permanent=true`
      )
      const adminPurge = await request.delete(
        `/api/tables/documents/records/${alsoKept.id}?purge=true`
      )

      // THEN: both succeed, no row is left, and the purged scan is gone
      expect(adminPermanent.status()).toBe(200)
      expect(adminPurge.status()).toBe(200)
      expect((await executeQuery('SELECT id FROM documents')).rows).toEqual([])
      expect((await request.get(`/api/buckets/system/files/${alsoKept.key}`)).status()).toBe(404)
    }
  )
})

/**
 * The built-in `admin` always deletes for good (`API-TABLES-RECORDS-DELETE-025`,
 * `-026`).
 *
 * A permanent delete and a purge are an admin-equivalent role's. The built-in `admin` always counts
 * as admin-equivalent, in addition to the app's top role; a role below `admin` is refused. Here the
 * custom `director` (level 90) outranks the built-in `admin` (level 80).
 */
const outrankedAdminArchiveApp = {
  name: 'regional-archive',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'director', level: 90 },
      { name: 'supervisor', level: 60 },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'director', 'supervisor'] as readonly string[],
        create: ['admin', 'director', 'supervisor'] as readonly string[],
        delete: ['admin', 'director', 'supervisor'] as readonly string[],
      },
    },
  ],
} as const

const ARCHIVE_ROWS =
  "INSERT INTO documents (id, title) VALUES (100, 'Bail rue Mercière 2019'), (101, 'Bail rue Mercière (copie)'), (102, 'Quittance de mars')"

/** Create an account holding `role`, and sign in as it. */
async function signInAsArchiveRole(
  fixtures: {
    readonly executeQuery: ExecuteQueryFn
    readonly signIn: (data: SignInData) => Promise<AuthResult>
    readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
  },
  role: string,
  email: string
): Promise<void> {
  const password = 'Archive-Pass-2026!'
  const { user } = await fixtures.createAuthenticatedUser({ email, password, name: email })
  await fixtures.executeQuery(`UPDATE auth.user SET role = $1 WHERE id = $2`, [role, user.id])
  await fixtures.signIn({ email, password })
}

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: the built-in admin always deletes for good', () => {
  test(
    'API-TABLES-RECORDS-DELETE-025: in an app whose custom role outranks admin, the built-in admin still permanently deletes and purges a record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, signIn, createAuthenticatedUser }) => {
      // GIVEN: an archive whose `director` outranks the built-in admin, and
      // Inès, who holds the built-in `admin` role
      await startServerWithSchema(outrankedAdminArchiveApp)
      await executeQuery(ARCHIVE_ROWS)
      await signInAsArchiveRole(
        { executeQuery, signIn, createAuthenticatedUser },
        'admin',
        'ines@archive.example'
      )

      // AND (control): she reads the documents and soft-deletes one
      expect((await request.get('/api/tables/documents/records')).status()).toBe(200)
      expect((await request.delete('/api/tables/documents/records/102')).status()).toBe(204)

      // WHEN: she permanently deletes one document and purges another
      const permanent = await request.delete('/api/tables/documents/records/100?permanent=true')
      const purged = await request.delete('/api/tables/documents/records/101?purge=true')

      // THEN: both are accepted, and neither row is left
      expect(permanent.status()).toBe(200)
      expect(purged.status()).toBe(200)
      const rows = await executeQuery('SELECT id FROM documents WHERE id IN (100, 101)')
      expect(rows.rows).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-DELETE-026: in the same app the top custom role permanently deletes and purges, and a role below admin is refused as for a missing record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, signIn, createAuthenticatedUser }) => {
      const fixtures = { executeQuery, signIn, createAuthenticatedUser }
      // GIVEN: the same archive; Sam is a supervisor granted delete
      await startServerWithSchema(outrankedAdminArchiveApp)
      await executeQuery(ARCHIVE_ROWS)
      await signInAsArchiveRole(fixtures, 'supervisor', 'sam@archive.example')

      // AND (control): his delete grant is real — he soft-deletes a receipt
      expect((await request.delete('/api/tables/documents/records/102')).status()).toBe(204)

      // WHEN: he tries to permanently delete one document and purge another
      const supervisorPermanent = await request.delete(
        '/api/tables/documents/records/100?permanent=true'
      )
      const supervisorPurge = await request.delete('/api/tables/documents/records/101?purge=true')

      // THEN: both answer as for a missing record, and both documents are live
      expect(supervisorPermanent.status()).toBe(404)
      expect(supervisorPurge.status()).toBe(404)
      const live = await executeQuery(
        'SELECT id FROM documents WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(live.rows.map((r) => Number(r.id))).toEqual([100, 101])

      // WHEN: Dana, a director, does the same
      await signInAsArchiveRole(fixtures, 'director', 'dana@archive.example')
      const directorPermanent = await request.delete(
        '/api/tables/documents/records/100?permanent=true'
      )
      const directorPurge = await request.delete('/api/tables/documents/records/101?purge=true')

      // THEN: both are accepted, and neither row is left
      expect(directorPermanent.status()).toBe(200)
      expect(directorPurge.status()).toBe(200)
      expect((await executeQuery('SELECT id FROM documents WHERE id IN (100, 101)')).rows).toEqual(
        []
      )
    }
  )
})

/**
 * The same archive, plus `legal_holds`, whose rows link to a document.
 * A permanent delete of a document still linked from a hold is refused by the reverse foreign key,
 * on both engines: nothing was submitted and the document exists, so the answer names the link.
 */
const heldArchiveApp = {
  ...outrankedAdminArchiveApp,
  tables: [
    ...outrankedAdminArchiveApp.tables,
    {
      id: 2,
      name: 'legal_holds',
      fields: [
        { id: 1, name: 'reason', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'document',
          type: 'relationship' as const,
          relatedTable: 'documents',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin'] as readonly string[],
      },
    },
  ],
} as const

/**
 * API-TABLES-RECORDS-DELETE-027's criterion, shared by the @spec and the
 * regression: the lease of rue Mercière (100) is held by legal hold 1, and the
 * signed-in admin permanently deletes it, then the unheld copy (101).
 */
const expectHeldLeaseRefused = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // WHEN: the admin permanently deletes the held lease
  const response = await request.delete('/api/tables/documents/records/100?permanent=true')

  // THEN: 409 CONFLICT, saying the record is still linked from legal_holds
  expect(response.status()).toBe(409)
  const body = await response.json()
  expect(body.code).toBe('CONFLICT')
  expect(body.message).toContain('legal_holds')

  // AND: the lease and its hold are both still there
  const lease = await executeQuery('SELECT id FROM documents WHERE id = 100')
  expect(lease.rows).toHaveLength(1)
  const hold = await executeQuery('SELECT document FROM legal_holds WHERE id = 1')
  expect(Number(hold.rows[0]?.document)).toBe(100)

  // AND (control): an unlinked document is still deleted for good
  expect((await request.delete('/api/tables/documents/records/101?permanent=true')).status()).toBe(
    200
  )
}

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: a record other rows still link to', () => {
  // Every role that may delete for good is admin-equivalent and reads every
  // table, so the generic 409 owed to a caller who may not read the linking
  // table has no HTTP road; the route still applies that read check.
  test(
    'API-TABLES-RECORDS-DELETE-027: a permanent delete of a record other rows still link to answers 409 naming the linking table, and the record survives',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, signIn, createAuthenticatedUser }) => {
      // GIVEN: the lease of rue Mercière is under a legal hold
      await startServerWithSchema(heldArchiveApp)
      await executeQuery(ARCHIVE_ROWS)
      await executeQuery(
        "INSERT INTO legal_holds (id, reason, document) VALUES (1, 'Contentieux bailleur 2026', 100)"
      )
      await signInAsArchiveRole(
        { executeQuery, signIn, createAuthenticatedUser },
        'admin',
        'ines@archive.example'
      )

      // WHEN: Inès, the built-in admin, permanently deletes the held lease
      // THEN: 409 naming legal_holds, and both rows survive
      await expectHeldLeaseRefused(request, executeQuery)
    }
  )
})

/**
 * The lease office with its legal holds, whose rows link to a document
 * (DELETE-028): a purge of a held document is refused by the link, as a
 * permanent delete is (027), and must take nothing with it — its scan
 * included, since the files are only removed once the row is.
 */
const heldLeaseOfficeApp = {
  ...leaseOfficeApp,
  tables: [
    ...leaseOfficeApp.tables,
    {
      id: 2,
      name: 'legal_holds',
      fields: [
        { id: 1, name: 'reason', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'document',
          type: 'relationship' as const,
          relatedTable: 'documents',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin'] as readonly string[],
      },
    },
  ],
} as const

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: a purge takes the files only with the row', () => {
  test(
    'API-TABLES-RECORDS-DELETE-028: a purge refused because other rows still link to the record keeps the record and its stored file',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Inès, the built-in admin, filed two scanned leases, and the
      // first is under a legal hold
      await startServerWithSchema(heldLeaseOfficeApp)
      await createAuthenticatedAdmin({ email: 'ines.marchal@lease.example' })
      const held = await fileScannedDocument(request, 'Bail rue Mercière 2019', 'bail-2019.pdf')
      const free = await fileScannedDocument(request, 'Bail quai Saint-Vincent', 'bail-qsv.pdf')
      await executeQuery(
        `INSERT INTO legal_holds (id, reason, document) VALUES (1, 'Contentieux bailleur 2026', ${held.id})`
      )

      // AND (control): both scans are stored before any purge is attempted
      expect((await request.get(`/api/buckets/system/files/${held.key}`)).status()).toBe(200)
      expect((await request.get(`/api/buckets/system/files/${free.key}`)).status()).toBe(200)

      // WHEN: she purges the held lease
      const purged = await request.delete(`/api/tables/documents/records/${held.id}?purge=true`)

      // THEN: the purge is refused with 409, naming the linking table
      expect(purged.status(), await purged.text()).toBe(409)
      const body = await purged.json()
      expect(body.code).toBe('CONFLICT')
      expect(body.message).toContain('legal_holds')

      // AND: the lease is still there, live, and its scan is still downloadable
      const lease = await executeQuery(
        `SELECT title FROM documents WHERE id = ${held.id} AND deleted_at IS NULL`
      )
      expect(lease.rows).toEqual([{ title: 'Bail rue Mercière 2019' }])
      expect((await request.get(`/api/buckets/system/files/${held.key}`)).status()).toBe(200)

      // AND (control): the unheld lease is purged, its scan with it
      const freed = await request.delete(`/api/tables/documents/records/${free.id}?purge=true`)
      expect(freed.status(), await freed.text()).toBe(200)
      expect((await request.get(`/api/buckets/system/files/${free.key}`)).status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-DELETE-029: a purge of a record already in the trash removes the record and its stored file',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Inès, the built-in admin, filed a scanned lease and sent it to the trash
      await startServerWithSchema(leaseOfficeApp)
      await createAuthenticatedAdmin({ email: 'ines.marchal@lease.example' })
      const lease = await fileScannedDocument(
        request,
        'Bail rue Mercière (annulé)',
        'bail-annule.pdf'
      )
      expect((await request.delete(`/api/tables/documents/records/${lease.id}`)).status()).toBe(204)

      // AND (control): the trashed lease is on disk, and its scan is still stored
      const trashed = await executeQuery(
        `SELECT title FROM documents WHERE id = ${lease.id} AND deleted_at IS NOT NULL`
      )
      expect(trashed.rows).toEqual([{ title: 'Bail rue Mercière (annulé)' }])
      expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(200)

      // WHEN: she purges it from the trash
      const purged = await request.delete(`/api/tables/documents/records/${lease.id}?purge=true`)

      // THEN: the purge succeeds, no row is left, and the scan is gone with it
      expect(purged.status(), await purged.text()).toBe(200)
      expect((await executeQuery(`SELECT id FROM documents WHERE id = ${lease.id}`)).rows).toEqual(
        []
      )
      expect((await request.get(`/api/buckets/system/files/${lease.key}`)).status()).toBe(404)
    }
  )
})

/**
 * A bulletin board whose every record-delete event is logged to `deletion_log`
 * by an automation (DELETE-030): one row per event, naming the notice.
 */
const noticeBoardApp = {
  name: 'bulletin-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
    },
    {
      id: 2,
      name: 'deletion_log',
      fields: [{ id: 1, name: 'notice', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'log-notice-deletion',
      trigger: { type: 'record' as const, table: 'notices', events: ['delete' as const] },
      actions: [
        {
          name: 'logDeletion',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'deletion_log', data: { notice: '{{trigger.data.record.id}}' } },
        },
      ],
    },
  ],
}

/**
 * API-TABLES-RECORDS-DELETE-030's criterion, shared by the @spec and the
 * regression, with the signed-in admin: a notice that goes to the trash and is
 * then purged logs ONE delete event (the soft delete's), and a live notice
 * deleted for good directly logs one too.
 */
const expectOneDeleteEventPerNotice = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const fileNotice = async (title: string): Promise<number> => {
    const created = await request.post('/api/tables/notices/records', { data: { title } })
    expect(created.status(), await created.text()).toBe(201)
    return Number(((await created.json()) as { id: number | string }).id)
  }
  const eventsFor = async (notice: number): Promise<number> =>
    (await executeQuery(`SELECT notice FROM deletion_log WHERE notice = '${notice}'`)).rows.length

  const cancelled = await fileNotice('Fermeture du parking le 3 novembre (annulée)')
  const expired = await fileNotice('Collecte des encombrants le 12 octobre')

  // GIVEN: the cancelled notice went to the trash, which logged its one delete event
  expect((await request.delete(`/api/tables/notices/records/${cancelled}`)).status()).toBe(204)
  await expect.poll(async () => eventsFor(cancelled)).toBe(1)

  // WHEN: the admin purges it from the trash
  const purged = await request.delete(`/api/tables/notices/records/${cancelled}?purge=true`)
  expect(purged.status(), await purged.text()).toBe(200)
  expect((await executeQuery(`SELECT id FROM notices WHERE id = ${cancelled}`)).rows).toEqual([])

  // AND (control): she permanently deletes the expired notice, still live
  const erased = await request.delete(`/api/tables/notices/records/${expired}?permanent=true`)
  expect(erased.status(), await erased.text()).toBe(200)

  // THEN: the live notice's direct permanent delete logs exactly one event
  await expect.poll(async () => eventsFor(expired)).toBe(1)

  // AND: the purge logged none of its own — the trashed notice still has one
  expect(await eventsFor(cancelled)).toBe(1)
}

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: a record leaves through the trash with one delete event', () => {
  test(
    'API-TABLES-RECORDS-DELETE-030: a purge of a record already in the trash fires no second record-delete automation event, while a live record deleted for good fires one',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Margaux, the built-in admin, runs a bulletin board whose deletions are logged
      await startServerWithSchema(noticeBoardApp)
      await createAuthenticatedAdmin({ email: 'margaux.leroy@bulletin.example' })

      // WHEN: she purges a notice from the trash, and deletes a live one for good
      // THEN: each notice logged exactly one delete event
      await expectOneDeleteEventPerNotice(request, executeQuery)
    }
  )
})

/** Recipes and the menus they are on: each side ticks the other. */
const menusAndRecipesApp = {
  name: 'canteen-menus',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'menus',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'recipes',
          type: 'relationship',
          relatedTable: 'recipes',
          relationType: 'many-to-many',
          displayField: 'title',
        },
      ],
    },
  ],
} as const

eachDialect(
  'US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: a record tied to several others',
  (dialect) => {
    test(
      'API-TABLES-RECORDS-DELETE-031: a permanent delete of a record tied to several others ends its links, from either side, and keeps the others',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: two recipes, on a summer menu and on a winter menu
        await startServerWithSchema(menusAndRecipesApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({ email: 'odile.farrant@canteen.example' })
        const add = async (table: string, fields: Readonly<Record<string, unknown>>) => {
          const response = await request.post(`/api/tables/${table}/records`, { data: { fields } })
          expect(response.status(), await response.text()).toBe(201)
          return String(((await response.json()) as { readonly id: string | number }).id)
        }
        const recipes = [
          await add('recipes', { title: 'Leek tart' }),
          await add('recipes', { title: 'Plum cake' }),
        ]
        const summer = await add('menus', { title: 'Summer', recipes })
        const winter = await add('menus', { title: 'Winter', recipes })
        const recipesOf = async (menu: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/tables/menus/records/${menu}`)
          expect(response.status()).toBe(200)
          const { fields } = (await response.json()) as {
            readonly fields: { readonly recipes: readonly (string | { readonly id: string })[] }
          }
          return fields.recipes.map((tied) => String(typeof tied === 'object' ? tied.id : tied))
        }
        expect(await recipesOf(winter)).toHaveLength(2)

        // WHEN: the summer menu is deleted for good, then one of the recipes
        const menu = await request.delete(`/api/tables/menus/records/${summer}?permanent=true`)
        expect(menu.ok(), await menu.text()).toBe(true)
        const recipe = await request.delete(
          `/api/tables/recipes/records/${recipes[0]}?permanent=true`
        )
        expect(recipe.ok(), await recipe.text()).toBe(true)

        // THEN: both are gone, and the winter menu keeps the recipe that is left
        expect((await request.get(`/api/tables/menus/records/${summer}`)).status()).toBe(404)
        expect((await request.get(`/api/tables/recipes/records/${recipes[0]}`)).status()).toBe(404)
        expect((await request.get(`/api/tables/recipes/records/${recipes[1]}`)).status()).toBe(200)
        expect(await recipesOf(winter)).toEqual([recipes[1]])
      }
    )
  }
)
