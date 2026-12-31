/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  PARITY_CALLERS,
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Upsert records (create or update)
 *
 * Source: specs/api/paths/tables/{tableId}/records/upsert/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** Upsert one note, merged on its slug, as the signed-in caller. */
const upsertNote = (request: APIRequestContext, fields: Record<string, unknown>) =>
  request.post('/api/tables/notes/records/upsert', {
    data: { records: [{ fields }], fieldsToMergeOn: ['slug'], returnRecords: true },
  })

/** Upsert one project, merged on its code, as the signed-in caller. */
const upsertProject = (request: APIRequestContext, fields: Record<string, unknown>) =>
  request.post('/api/tables/projects/records/upsert', {
    data: { records: [{ fields }], fieldsToMergeOn: ['code'], returnRecords: true },
  })

/** Projects filed under labels, some of which a row-level read rule hides. */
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
        { id: 1, name: 'code', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'label',
          type: 'relationship' as const,
          relatedTable: 'labels',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
}

test.describe('US-RECORDS-API-UPSERT-RECORDS: Upsert records (create or update)', () => {
  // ============================================================================
  // @spec tests (one per spec) - EXHAUSTIVE coverage
  // ============================================================================

  test(
    'API-TABLES-RECORDS-UPSERT-001: should return 200 with created=1, updated=1',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table 'users' with existing record (email='john@example.com', name='John')
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO users (email, name, status)
        VALUES ('john@example.com', 'John', 'active')
      `)

      // WHEN: Upsert with fieldsToMergeOn=['email'] - 1 existing match, 1 new record
      const response = await request.post('/api/tables/1/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            {
              fields: {
                email: 'john@example.com',
                name: 'John Updated',
                status: 'active',
              },
            },
            {
              fields: {
                email: 'jane@example.com',
                name: 'Jane Smith',
                status: 'active',
              },
            },
          ],
          fieldsToMergeOn: ['email'],
          returnRecords: true,
        },
      })

      // THEN: Returns 200 with created=1, updated=1, and records array
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('created')
      expect(data).toHaveProperty('updated')
      expect(data).toHaveProperty('records')
      expect(data.created).toBe(1)
      expect(data.updated).toBe(1)
      expect(data.records).toHaveLength(2)

      // Verify database contains both records with correct data
      const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      // THEN: assertion
      expect(result.rows[0].count).toBe('2')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-002: should return 200 with created=2, updated=0',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table 'users' with 0 records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'users',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: Upsert with fieldsToMergeOn=['email'] - both records are new
      const response = await request.post('/api/tables/2/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            {
              fields: {
                email: 'john@example.com',
                name: 'John Doe',
              },
            },
            {
              fields: {
                email: 'jane@example.com',
                name: 'Jane Smith',
              },
            },
          ],
          fieldsToMergeOn: ['email'],
          returnRecords: true,
        },
      })

      // THEN: Returns 200 with created=2, updated=0, and records array
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.created).toBe(2)
      expect(data.updated).toBe(0)
      expect(data.records).toHaveLength(2)

      // Verify database contains both new records
      const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      // THEN: assertion
      expect(result.rows[0].count).toBe('2')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-003: should return 400 with rollback on validation error',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table 'users' with email NOT NULL constraint
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'users',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: Upsert with 1 valid record and 1 missing email (validation error)
      const response = await request.post('/api/tables/3/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            {
              fields: {
                email: 'valid@example.com',
                name: 'Valid User',
              },
            },
            {
              fields: {
                name: 'Invalid User',
              },
            },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 400 BatchValidationError, no records created/updated (rollback)
      expect(response.status()).toBe(400)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data).toHaveProperty('details')

      // Verify no records created due to transaction rollback
      const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      // THEN: assertion
      expect(result.rows[0].count).toBe('0')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-004: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: An unauthenticated user with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (email, name)
        VALUES ('alice@example.com', 'Alice Cooper')
      `)

      // WHEN: User attempts upsert without auth token
      const response = await request.post('/api/tables/4/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [{ fields: { email: 'alice@example.com', name: 'Updated Alice' } }],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 401 Unauthorized error
      expect(response.status()).toBe(401)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data).toHaveProperty('message')

      // Verify no records created or updated in database
      const result = await executeQuery(`
        SELECT name FROM employees WHERE email='alice@example.com'
      `)
      // THEN: assertion
      expect(result.rows[0].name).toBe('Alice Cooper')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-005: should return 404 when member lacks create permission (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A member user without create permission
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            permissions: {
              create: ['admin'],
            },
          },
        ],
      })

      await createAuthenticatedMember()

      // WHEN: Member attempts upsert with new records
      const response = await request.post('/api/tables/5/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [{ fields: { email: 'alice@example.com', name: 'Alice Cooper' } }],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-006: should return 404 when member lacks update permission (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member who MAY create but may not update.
      //
      // Every operation is listed explicitly because an omitted key is not a
      // grant. Granting create is what makes the update gate the only thing standing between the
      // member and a successful rewrite of Alice's row.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              update: ['admin'],
            },
          },
        ],
      })

      await createAuthenticatedMember()
      await executeQuery(`
        INSERT INTO employees (email, name)
        VALUES ('alice@example.com', 'Alice Cooper')
      `)

      // WHEN: Member attempts upsert with existing records
      const response = await request.post('/api/tables/6/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [{ fields: { email: 'alice@example.com', name: 'Updated Alice' } }],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
      // AND: it is the UPDATE gate that refused, not the create gate. The two
      // are distinguishable only by `message` — 'Not found' is the update
      // refusal, 'Resource not found' the create one — so without this the test
      // cannot say which check it is actually pinning.
      expect(data.message).toBe('Not found')

      // AND: the row is untouched. Status alone would still pass if the gate
      // were removed and the write then failed for an unrelated reason; this
      // pins the outcome the gate exists to prevent.
      const after = await executeQuery(
        `SELECT name FROM employees WHERE email = 'alice@example.com'`
      )
      expect(after.rows[0].name).toBe('Alice Cooper')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-007: should return 404 for viewer (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: A viewer user with read-only access
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', unique: true }],
          },
        ],
      })

      await createAuthenticatedViewer()

      // WHEN: Viewer attempts upsert
      const response = await request.post('/api/tables/7/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [{ fields: { name: 'Project Alpha' } }],
          fieldsToMergeOn: ['name'],
        },
      })

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-008: should return 404 when creating with protected field (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A member user with field-level write restrictions (salary protected)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })

      await createAuthenticatedMember()

      // WHEN: Member attempts upsert creating record with protected field
      const response = await request.post('/api/tables/9/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            { fields: { email: 'alice@example.com', name: 'Alice Cooper', salary: 85_000 } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized; protected field name MUST NOT leak)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-009: should return 404 when updating with protected field (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member user with field-level write restrictions (salary protected)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 10,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })

      await createAuthenticatedMember()
      await executeQuery(`
        INSERT INTO employees (email, name, salary)
        VALUES ('alice@example.com', 'Alice Cooper', 75000)
      `)

      // WHEN: Member attempts upsert updating record with protected field
      const response = await request.post('/api/tables/10/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            { fields: { email: 'alice@example.com', name: 'Updated Alice', salary: 90_000 } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized; protected field name MUST NOT leak)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-010: should return 400 for readonly fields',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An admin user attempting to set readonly fields
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 11,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'created_at', type: 'created-at' },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin()

      // WHEN: Admin upserts with id or created_at in payload
      const response = await request.post('/api/tables/11/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [{ fields: { id: 999, email: 'alice@example.com', name: 'Alice Cooper' } }],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 400 Validation Error
      expect(response.status()).toBe(400)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data.code).toBe('VALIDATION_ERROR')
      expect(typeof data.message).toBe('string')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-011: should filter protected fields from response',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member user with field-level read restrictions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 13,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
          },
        ],
      })

      await createAuthenticatedMember()
      await executeQuery(`
        INSERT INTO employees (email, name, salary)
        VALUES ('alice@example.com', 'Alice', 75000)
      `)

      // WHEN: Member upserts records successfully
      const response = await request.post('/api/tables/13/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            { fields: { email: 'alice@example.com', name: 'Updated Alice', salary: 80_000 } },
            { fields: { email: 'bob@example.com', name: 'Bob Smith', salary: 85_000 } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 200 with protected fields filtered from response
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.created).toBe(1)
      expect(data.updated).toBe(1)
      expect(data.records[0].fields.name).toBe('Updated Alice')
      expect(data.records[1].fields.name).toBe('Bob Smith')

      // Salary field not in response
      // THEN: assertion
      expect(data.records[0].fields).not.toHaveProperty('salary')
      expect(data.records[1].fields).not.toHaveProperty('salary')
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-012: should return 200 with all fields for admin',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An admin user with full permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 14,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin()
      await executeQuery(`
        INSERT INTO employees (email, name, salary)
        VALUES ('charlie@example.com', 'Charlie', 120000)
      `)

      // WHEN: Admin upserts records with all fields
      const response = await request.post('/api/tables/14/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            { fields: { email: 'charlie@example.com', name: 'Updated Charlie', salary: 130_000 } },
            { fields: { email: 'diana@example.com', name: 'Diana Prince', salary: 95_000 } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 200 with all fields visible in response
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.created).toBe(1)
      expect(data.updated).toBe(1)
      expect(data.records[0].fields.name).toBe('Updated Charlie')
      expect(data.records[0].fields.salary).toBe(130_000)
      expect(data.records[1].fields.name).toBe('Diana Prince')
      expect(data.records[1].fields.salary).toBe(95_000)
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-013: should enforce combined permissions',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member with create/update permission but field restrictions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 15,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
          },
        ],
      })

      await createAuthenticatedMember()
      await executeQuery(`
        INSERT INTO employees (email, name, salary) VALUES
          ('alice@example.com', 'Alice', 75000),
          ('bob@example.com', 'Bob', 85000)
      `)

      // WHEN: Member upserts mixed creates/updates with only permitted fields
      const response = await request.post('/api/tables/15/records/upsert', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          records: [
            { fields: { email: 'alice@example.com', name: 'Updated Alice', salary: 80_000 } },
            { fields: { email: 'bob@example.com', name: 'Updated Bob', salary: 90_000 } },
            { fields: { email: 'charlie@example.com', name: 'Charlie Davis', salary: 70_000 } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: Returns 200 with field filtering applied across all records
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.created).toBe(1)
      expect(data.updated).toBe(2)

      // Salary field not in response for all records
      // THEN: assertion
      expect(data.records[0].fields).not.toHaveProperty('salary')
      expect(data.records[1].fields).not.toHaveProperty('salary')
      expect(data.records[2].fields).not.toHaveProperty('salary')
    }
  )

  // ==========================================================================
  // A `required` field carrying a `default` is not "missing"
  //
  // `POST /records` exempts a required field that declares a `default`: the
  // generated column gets a `DEFAULT` clause, so omitting the field is how the
  // operator ASKED for that value (API-TABLES-RECORDS-CREATE-018). The upsert route applies the
  // same exemption, on its create branch and on its update branch. The three arms below are one
  // test on purpose: the contract is AGREEMENT between the routes and between the branches, and
  // only asserting them side by side can catch one of them drifting.
  // ==========================================================================
  test(
    'API-TABLES-RECORDS-UPSERT-014: should accept an omitted required field that declares a default, on both branches',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A catalogue whose `status` is required AND defaulted — the shape
      // an operator reaches for when a column must always hold one of a fixed
      // set and new rows start in a known state.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 16,
            name: 'products',
            fields: [
              { id: 1, name: 'sku', type: 'single-line-text', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'live'],
                required: true,
                default: 'draft',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // CONTROL: the create route accepts the payload and applies the default.
      // This is the answer the upsert route has to match; without it the test
      // could be satisfied by making BOTH routes reject.
      const control = await request.post('/api/tables/products/records', {
        data: { sku: 'SKU-A', name: 'Anvil' },
      })
      expect(control.status()).toBe(201)
      expect((await control.json()).fields.status).toBe('draft')

      // WHEN: The same payload arrives through upsert for a sku that does not
      // exist yet — the CREATE branch
      const created = await request.post('/api/tables/products/records/upsert', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          records: [{ fields: { sku: 'SKU-B', name: 'Bolt' } }],
          fieldsToMergeOn: ['sku'],
          returnRecords: true,
        },
      })

      // THEN: The record is created and the default is applied — asserted on
      // the stored VALUE, not merely on the status code, so a 200 that wrote a
      // null `status` still fails.
      expect(created.status()).toBe(200)
      const createdBody = await created.json()
      expect(createdBody.created).toBe(1)
      expect(createdBody.records[0].fields.status).toBe('draft')

      // WHEN: The same payload arrives for a sku that DOES exist — the UPDATE
      // branch. The required-field check runs before the branch is chosen, so
      // an exemption that only reached the create path would fail here.
      const updated = await request.post('/api/tables/products/records/upsert', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          records: [{ fields: { sku: 'SKU-A', name: 'Anvil MkII' } }],
          fieldsToMergeOn: ['sku'],
          returnRecords: true,
        },
      })

      // THEN: The record is updated and the untouched `status` survives.
      expect(updated.status()).toBe(200)
      const updatedBody = await updated.json()
      expect(updatedBody.updated).toBe(1)
      expect(updatedBody.records[0].fields.name).toBe('Anvil MkII')
      expect(updatedBody.records[0].fields.status).toBe('draft')

      // AND: a required field with NO default is still enforced. The inverse
      // control — exempting every required field would satisfy everything above
      // while removing the constraint entirely.
      const missing = await request.post('/api/tables/products/records/upsert', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          records: [{ fields: { sku: 'SKU-C' } }],
          fieldsToMergeOn: ['sku'],
        },
      })
      expect(missing.status()).toBe(400)
      const missingBody = await missing.json()
      expect(missingBody.code).toBe('VALIDATION_ERROR')
      expect(JSON.stringify(missingBody.details)).toContain('name')
    }
  )

  // Both branches of an upsert are judged by the table's row-level rules, not by
  // the table-level grants alone: a member may neither merge onto a row those
  // rules hide from her nor hand a row of hers to someone else, both of which a
  // PATCH of hers is refused with 404.
  test(
    'API-TABLES-RECORDS-UPSERT-015: should answer to the row-level rules a PATCH and a create answer to',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: notes only their owner may read or edit, and create only as their own
      const mine = { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' }
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 17,
            name: 'notes',
            fields: [
              { id: 1, name: 'slug', type: 'single-line-text' as const, unique: true },
              { id: 2, name: 'body', type: 'single-line-text' as const },
              { id: 3, name: 'owner_id', type: 'single-line-text' as const },
            ],
            permissions: {
              read: 'authenticated' as const,
              create: 'authenticated' as const,
              update: 'authenticated' as const,
            },
            rowLevelPermissions: {
              read: { when: mine },
              write: { when: mine },
              create: { when: mine },
            },
          },
        ],
      } as never)
      const alice = await createAuthenticatedMember({ email: 'alice@notes.example' })
      const bob = await createAuthenticatedMember({ email: 'bob@notes.example' })
      await executeQuery(
        `INSERT INTO notes (slug, body, owner_id) VALUES
          ('bob-plan', 'Q3 plan', '${bob.user.id}'),
          ('alice-salary', 'Private', '${alice.user.id}')`
      )
      const upsert = (fields: Record<string, unknown>) =>
        request.post('/api/tables/notes/records/upsert', {
          data: { records: [{ fields }], fieldsToMergeOn: ['slug'], returnRecords: true },
        })

      // WHEN: Bob merges onto the note only Alice may read
      const hidden = await upsert({ slug: 'alice-salary', body: 'Overwritten' })

      // THEN: it is refused as a PATCH of that note is, and nothing of it is returned
      expect(hidden.status()).toBe(404)
      expect(await hidden.text()).not.toContain('Private')

      // WHEN: Bob hands his own note to Alice through the update branch
      const handedOff = await upsert({ slug: 'bob-plan', owner_id: alice.user.id })

      // THEN: it is refused, the row as written being out of his reach
      expect(handedOff.status()).toBe(404)

      // WHEN: Bob creates a note in Alice's name through the create branch
      const forged = await upsert({ slug: 'forged', body: 'x', owner_id: alice.user.id })

      // THEN: it is refused as a create outside his scope is
      expect(forged.status()).toBe(404)

      // WHEN (control): Bob updates his own note and creates one of his own
      const own = await upsert({ slug: 'bob-plan', body: 'Q4 plan' })
      const created = await upsert({ slug: 'bob-new', body: 'New', owner_id: bob.user.id })

      // THEN: both go through
      expect(own.status()).toBe(200)
      expect(created.status()).toBe(200)

      // AND: Alice's note, and who owns what, are untouched
      const { rows } = await executeQuery('SELECT slug, body, owner_id FROM notes ORDER BY slug')
      expect(rows).toEqual([
        { slug: 'alice-salary', body: 'Private', owner_id: alice.user.id },
        { slug: 'bob-new', body: 'New', owner_id: bob.user.id },
        { slug: 'bob-plan', body: 'Q4 plan', owner_id: bob.user.id },
      ])
    }
  )

  // The link target is judged by the caller's read rules: a link to a label her
  // row-level read rule hides answers the same 400 VALIDATION_ERROR as a link to
  // a label that does not exist, on both branches.
  test(
    'API-TABLES-RECORDS-UPSERT-016: should answer a link to a row the caller may not read as a link to a missing row, on both branches, and write nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a team label, a private label Theo owns, a project merged on its
      // code, and Maya, a member who may read the team label only
      await startServerWithSchema(labelledProjectsApp)
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, code, title, label) VALUES (100, 'P-100', 'Studio rebrand', 1)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya upserts a new project under the team label
      const readable = await upsertProject(request, {
        code: 'P-200',
        title: 'Website refresh',
        label: 1,
      })

      // THEN: it is created
      expect(readable.status()).toBe(200)
      // AND: its label reads as the related record's id, a string, as the records API answers it
      const upserted = (await readable.json()) as { records: { fields: { label?: unknown } }[] }
      expect(upserted.records[0]?.fields.label).toBe('1')

      // WHEN: she upserts a new project under a label that does not exist,
      // then under Theo's private label
      const missingCreate = await upsertProject(request, {
        code: 'P-300',
        title: 'Hiring plan',
        label: 99,
      })
      const hiddenCreate = await upsertProject(request, {
        code: 'P-300',
        title: 'Hiring plan',
        label: 3,
      })

      // THEN: the create branch refuses both with the same answer
      expect(missingCreate.status()).toBe(400)
      expect(hiddenCreate.status()).toBe(missingCreate.status())
      expect(await hiddenCreate.json()).toEqual(await missingCreate.json())

      // WHEN: she moves the existing project to a label that does not exist,
      // then to Theo's private label
      const missingUpdate = await upsertProject(request, { code: 'P-100', label: 99 })
      const hiddenUpdate = await upsertProject(request, { code: 'P-100', label: 3 })

      // THEN: the update branch refuses both with the same answer
      expect(missingUpdate.status()).toBe(400)
      expect(hiddenUpdate.status()).toBe(missingUpdate.status())
      expect(await hiddenUpdate.json()).toEqual(await missingUpdate.json())

      // AND: nothing was filed under the private label, and no refused project exists
      const { rows } = await executeQuery('SELECT code, label FROM projects ORDER BY code')
      expect(rows).toEqual([
        { code: 'P-100', label: 1 },
        { code: 'P-200', label: 1 },
      ])
    }
  )

  // A PATCH may send back the many-to-one key a record already holds even when
  // the caller may not read that row. An upsert's update branch answers as a
  // PATCH of the matched row, so an idempotent sync may re-send a row it synced
  // before.
  test(
    'API-TABLES-RECORDS-UPSERT-017: should accept on the update branch a many-to-one key the matched row already holds, even one the caller may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project already filed under a private label Theo owns, and
      // Maya, a member who may read team labels only
      await startServerWithSchema(labelledProjectsApp)
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, code, title, label) VALUES (100, 'P-100', 'Due diligence', 3)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): she PATCHes the project, sending back the key it holds
      const patched = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { title: 'Due diligence, phase one', label: 3 } },
      })

      // THEN: a link the record already holds is not a new link
      expect(patched.status()).toBe(200)

      // WHEN: her sync upserts the same project on its code, sending the same key
      const synced = await upsertProject(request, {
        code: 'P-100',
        title: 'Due diligence, phase two',
        label: 3,
      })

      // THEN: the update branch accepts it as the PATCH did
      expect(synced.status()).toBe(200)

      // AND: the project is retitled and still filed under the private label
      const { rows } = await executeQuery('SELECT title, label FROM projects WHERE id = 100')
      expect(rows[0]).toEqual({ title: 'Due diligence, phase two', label: 3 })

      // AND (control): moving another row onto that label is still refused
      const moved = await upsertProject(request, { code: 'P-200', title: 'Hiring plan', label: 3 })
      expect(moved.status()).toBe(400)
    }
  )

  // ============================================================================
  // @regression test (exactly one) - OPTIMIZED integration
  // Covers: upsert create/update, validation, auth, permissions, field-level restrictions, response
  // filtering
  // ============================================================================

  test(
    'API-TABLES-RECORDS-UPSERT-REGRESSION: user can complete full upsert workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(90_000)

      // GIVEN: Consolidated configuration from all @spec tests
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [
                {
                  field: 'salary',
                  read: ['admin'],
                  write: ['admin'],
                },
              ],
            },
          },
          {
            id: 3,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', unique: true }],
            permissions: {
              create: ['admin'],
            },
          },
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'created_at', type: 'created-at' },
            ],
          },
          {
            id: 5,
            name: 'products',
            fields: [
              { id: 1, name: 'sku', type: 'single-line-text', required: true, unique: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'live'],
                required: true,
                default: 'draft',
              },
            ],
          },
          {
            id: 6,
            name: 'notes',
            fields: [
              { id: 1, name: 'slug', type: 'single-line-text', unique: true },
              { id: 2, name: 'body', type: 'single-line-text' },
              { id: 3, name: 'owner_id', type: 'single-line-text' },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
            },
            rowLevelPermissions: {
              read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
              write: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
              create: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
            },
          },
        ],
      })

      // Step 004 must run BEFORE authentication (tests unauthenticated access)
      await test.step('API-TABLES-RECORDS-UPSERT-004: should return 401 Unauthorized', async () => {
        const response = await request.post('/api/tables/1/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { email: 'test@example.com', name: 'Test User' } }],
            fieldsToMergeOn: ['email'],
          },
        })

        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // Authenticate user for remaining steps (member role by default)
      await createAuthenticatedUser()

      // Seed data for upsert tests
      await executeQuery(`
        INSERT INTO users (email, name, status)
        VALUES ('existing@example.com', 'Existing User', 'active')
      `)
      await executeQuery(`
        INSERT INTO employees (email, name, salary)
        VALUES ('alice@example.com', 'Alice Cooper', 75000)
      `)

      await test.step('API-TABLES-RECORDS-UPSERT-001: should return 200 with created=1, updated=1', async () => {
        const response = await request.post('/api/tables/1/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              {
                fields: {
                  email: 'existing@example.com',
                  name: 'Updated Existing',
                  status: 'active',
                },
              },
              { fields: { email: 'new@example.com', name: 'New User', status: 'active' } },
            ],
            fieldsToMergeOn: ['email'],
            returnRecords: true,
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('created')
        expect(data).toHaveProperty('updated')
        expect(data).toHaveProperty('records')
        expect(data.created).toBe(1)
        expect(data.updated).toBe(1)
        expect(data.records).toHaveLength(2)

        const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        expect(result.rows[0].count).toBe('2')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-002: should return 200 with created=2, updated=0', async () => {
        const response = await request.post('/api/tables/1/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'john@example.com', name: 'John Doe' } },
              { fields: { email: 'jane@example.com', name: 'Jane Smith' } },
            ],
            fieldsToMergeOn: ['email'],
            returnRecords: true,
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.created).toBe(2)
        expect(data.updated).toBe(0)
        expect(data.records).toHaveLength(2)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-003: should return 400 with rollback on validation error', async () => {
        const countBefore = await executeQuery(`SELECT COUNT(*) as count FROM users`)

        const response = await request.post('/api/tables/1/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'valid@example.com', name: 'Valid User' } },
              { fields: { name: 'Invalid - Missing Email' } },
            ],
            fieldsToMergeOn: ['email'],
          },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('details')

        // Verify rollback - no records created
        const countAfter = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        expect(countAfter.rows[0].count).toBe(countBefore.rows[0].count)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-005: should return 404 when member lacks create permission (S1 anti-enumeration)', async () => {
        // projects table (id: 3) has create restricted to admin only
        // Default user is member, so create would be rejected with 404 (anti-enumeration per S1)
        const response = await request.post('/api/tables/3/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { name: 'New Project' } }],
            fieldsToMergeOn: ['name'],
          },
        })

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-007: should return 404 for viewer with read-only access (S1 anti-enumeration)', async () => {
        // projects table (id: 3) has create restricted to admin only
        const response = await request.post('/api/tables/3/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { name: 'Viewer Project' } }],
            fieldsToMergeOn: ['name'],
          },
        })

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-008: should return 404 when creating record with protected field (S1 anti-enumeration)', async () => {
        // employees table (id: 2) has salary write restricted to admin only
        const response = await request.post('/api/tables/2/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'newperson@example.com', name: 'New Person', salary: 100_000 } },
            ],
            fieldsToMergeOn: ['email'],
          },
        })

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-009: should return 404 when updating record with protected field (S1 anti-enumeration)', async () => {
        // employees table (id: 2) has salary write restricted to admin only
        const response = await request.post('/api/tables/2/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Updated Alice', salary: 90_000 } },
            ],
            fieldsToMergeOn: ['email'],
          },
        })

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-010: should return 400 for readonly fields', async () => {
        // tasks table (id: 4) has created_at as readonly (created-at type)
        // Readonly field validation returns 400 VALIDATION_ERROR (not 403 FORBIDDEN)
        const response = await request.post('/api/tables/4/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { id: 999, email: 'test@example.com', name: 'Test' } }],
            fieldsToMergeOn: ['email'],
          },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-011: should filter protected fields from response for member', async () => {
        // employees table (id: 2) - member cannot read salary
        const response = await request.post('/api/tables/2/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Updated Alice' } },
              { fields: { email: 'bob@example.com', name: 'Bob Smith' } },
            ],
            fieldsToMergeOn: ['email'],
            returnRecords: true,
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.created).toBe(1)
        expect(data.updated).toBe(1)
        expect(data.records[0].fields.name).toBe('Updated Alice')
        expect(data.records[1].fields.name).toBe('Bob Smith')
        // Salary field not in response for member
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-013: should enforce combined permissions across create/update', async () => {
        // employees table (id: 2) - member can create/update but salary is filtered
        const response = await request.post('/api/tables/2/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Combined Update' } },
              { fields: { email: 'bob@example.com', name: 'Combined Bob' } },
              { fields: { email: 'charlie@example.com', name: 'Charlie New' } },
            ],
            fieldsToMergeOn: ['email'],
            returnRecords: true,
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.created).toBe(1)
        expect(data.updated).toBe(2)
        // Verify field filtering applied across all records
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')
        expect(data.records[2].fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-UPSERT-006: member upserting with protected field returns 404 (S1 anti-enumeration)', async () => {
        // Note: In regression flow, user is member. The @spec test validates
        // admin can upsert with protected fields. Here we verify member gets 404
        // (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized).
        const response = await request.post('/api/tables/2/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              {
                fields: { email: 'admin-upsert@example.com', name: 'Admin Upsert', salary: 95_000 },
              },
            ],
            fieldsToMergeOn: ['email'],
          },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-012: Return 400 when exceeding record limit', async () => {
        const records = Array.from({ length: 1001 }, (_, i) => ({
          fields: { email: `upsert${i}@batch.example`, name: `User ${i}` },
        }))
        const response = await request.post('/api/tables/1/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: { records, fieldsToMergeOn: ['email'] },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-014: an omitted required field with a default is accepted on both branches', async () => {
        // CREATE branch: the default is applied. Asserted on the stored value,
        // so a 200 that wrote a null `status` still fails.
        const created = await request.post('/api/tables/5/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { sku: 'SKU-B', name: 'Bolt' } }],
            fieldsToMergeOn: ['sku'],
            returnRecords: true,
          },
        })
        expect(created.status()).toBe(200)
        const createdBody = await created.json()
        expect(createdBody.created).toBe(1)
        expect(createdBody.records[0].fields.status).toBe('draft')

        // UPDATE branch: the required-field check runs before the branch is
        // chosen, so an exemption reaching only create would fail here.
        const updated = await request.post('/api/tables/5/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { sku: 'SKU-B', name: 'Bolt MkII' } }],
            fieldsToMergeOn: ['sku'],
            returnRecords: true,
          },
        })
        expect(updated.status()).toBe(200)
        const updatedBody = await updated.json()
        expect(updatedBody.updated).toBe(1)
        expect(updatedBody.records[0].fields.status).toBe('draft')

        // Inverse control: a required field with NO default is still enforced.
        const missing = await request.post('/api/tables/5/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { sku: 'SKU-C' } }],
            fieldsToMergeOn: ['sku'],
          },
        })
        expect(missing.status()).toBe(400)
      })

      // Last: it signs in two fresh members, so the session changes hands.
      await test.step('API-TABLES-RECORDS-UPSERT-015: an upsert answers to the row-level rules a PATCH and a create answer to', async () => {
        const alice = await createAuthenticatedMember({ email: 'alice@notes.example' })
        const bob = await createAuthenticatedMember({ email: 'bob@notes.example' })
        await executeQuery(
          `INSERT INTO notes (slug, body, owner_id) VALUES
            ('bob-plan', 'Q3 plan', '${bob.user.id}'),
            ('alice-salary', 'Private', '${alice.user.id}')`
        )
        const hidden = await upsertNote(request, { slug: 'alice-salary', body: 'Overwritten' })
        expect(hidden.status()).toBe(404)
        expect(await hidden.text()).not.toContain('Private')
        expect(
          (await upsertNote(request, { slug: 'bob-plan', owner_id: alice.user.id })).status()
        ).toBe(404)
        expect(
          (
            await upsertNote(request, { slug: 'forged', body: 'x', owner_id: alice.user.id })
          ).status()
        ).toBe(404)
        expect((await upsertNote(request, { slug: 'bob-plan', body: 'Q4 plan' })).status()).toBe(
          200
        )
        const { rows } = await executeQuery('SELECT slug, body, owner_id FROM notes ORDER BY slug')
        expect(rows).toEqual([
          { slug: 'alice-salary', body: 'Private', owner_id: alice.user.id },
          { slug: 'bob-plan', body: 'Q4 plan', owner_id: bob.user.id },
        ])
      })

      // ── Story 1: an upsert cannot tell a hidden link target from a missing one

      {
        await test.step('API-TABLES-RECORDS-UPSERT-LINK-TARGET-REGRESSION: an upsert cannot tell a hidden link target from a missing one', async () => {
          await startServerWithSchema(labelledProjectsApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, code, title, label) VALUES (100, 'P-100', 'Studio rebrand', 1)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-UPSERT-016: should answer a link to a row the caller may not read as a link to a missing row, on both branches, and write nothing', async () => {
          const readable = await upsertProject(request, {
            code: 'P-200',
            title: 'Website refresh',
            label: 1,
          })
          expect(readable.status()).toBe(200)
          const missingCreate = await upsertProject(request, {
            code: 'P-300',
            title: 'Hiring plan',
            label: 99,
          })
          const hiddenCreate = await upsertProject(request, {
            code: 'P-300',
            title: 'Hiring plan',
            label: 3,
          })
          expect(missingCreate.status()).toBe(400)
          expect(hiddenCreate.status()).toBe(missingCreate.status())
          expect(await hiddenCreate.json()).toEqual(await missingCreate.json())
          const missingUpdate = await upsertProject(request, { code: 'P-100', label: 99 })
          const hiddenUpdate = await upsertProject(request, { code: 'P-100', label: 3 })
          expect(missingUpdate.status()).toBe(400)
          expect(hiddenUpdate.status()).toBe(missingUpdate.status())
          expect(await hiddenUpdate.json()).toEqual(await missingUpdate.json())
          const { rows } = await executeQuery('SELECT code, label FROM projects ORDER BY code')
          expect(rows).toEqual([
            { code: 'P-100', label: 1 },
            { code: 'P-200', label: 1 },
          ])
        })
      }

      // ── Story 2: an upsert re-sending a hidden key its matched row already holds goes through

      {
        await test.step('API-TABLES-RECORDS-UPSERT-LINK-TARGET-REGRESSION-2: an upsert re-sending a hidden key its matched row already holds goes through', async () => {
          await startServerWithSchema(labelledProjectsApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, code, title, label) VALUES (100, 'P-100', 'Due diligence', 3)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-UPSERT-017: should accept on the update branch a many-to-one key the matched row already holds, even one the caller may not read', async () => {
          const synced = await upsertProject(request, {
            code: 'P-100',
            title: 'Due diligence, phase two',
            label: 3,
          })
          expect(synced.status()).toBe(200)
          const { rows } = await executeQuery('SELECT title, label FROM projects WHERE id = 100')
          expect(rows[0]).toEqual({ title: 'Due diligence, phase two', label: 3 })
          const moved = await upsertProject(request, {
            code: 'P-200',
            title: 'Hiring plan',
            label: 3,
          })
          expect(moved.status()).toBe(400)
        })
      }

      // ── Story 3: an upsert on a row-level table admits exactly the callers its records admit

      {
        const { cast } =
          await test.step('API-TABLES-RECORDS-UPSERT-REGRESSION-2: an upsert on a row-level table admits exactly the callers its records admit', async () => {
            await startServerWithSchema(PARITY_DESK_APP as never, { freshDatabase: true })
            const cast = await enrolParityCast({
              request,
              executeQuery,
              signIn,
              createAuthenticatedAdmin,
              createCaller: createAuthenticatedMember,
            })
            return { cast }
          })

        await test.step('API-TABLES-RECORDS-UPSERT-018: an assignment role and a group upsert, a withdrawn grant does not', async () => {
          await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
          const answers = await askEveryParityCaller(signIn, cast, async (caller) =>
            (
              await request.post('/api/tables/cases/records/upsert', {
                data: {
                  records: [{ fields: { title: `${caller} upserted case`, status: 'open' } }],
                  fieldsToMergeOn: ['title'],
                },
              })
            ).status()
          )
          expect(answers).toEqual({
            assigned: 200,
            groupMember: 200,
            nonMember: 404,
            otherGroup: 404,
            removed: 404,
          })
          const upserted = await executeQuery(
            "SELECT title FROM cases WHERE title LIKE '% upserted case' ORDER BY title"
          )
          expect(upserted.rows.map((row) => row.title)).toEqual([
            'assigned upserted case',
            'groupMember upserted case',
          ])
        })
      }

      // ── Story 4: a quote its writer may not list is, to his upsert, a quote that does not exist

      {
        const ids =
          await test.step('API-TABLES-RECORDS-UPSERT-REGRESSION-3: a member upserts on the quote desk, where he lists two quotes of three', async () => {
            await startServerWithSchema(quoteDeskApp, { freshDatabase: true })
            const hugo = await createAuthenticatedMember(HUGO)
            await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
            const seeded = await seedQuoteDesk(request, hugo.user.id)
            await signIn(HUGO)
            return seeded
          })

        await test.step('API-TABLES-RECORDS-UPSERT-019: an upsert matching only a quote he may not list answers as one matching none, and leaves it as it was', async () => {
          const { missing, kept } = await upsertMissingAndKept(request)
          expect(kept).toEqual(missing)
          const { rows } = await executeQuery('SELECT amount FROM quotes WHERE id = $1', [
            ids['DV-2026-0072'],
          ])
          expect(Number(rows[0]?.amount)).toBe(9800)
        })
      }

      // ── Story 5: an upsert error names only the fields its writer may read
      await test.step('API-TABLES-RECORDS-UPSERT-020: a missing required field the writer may not read is refused unnamed, one she may read is named', async () => {
        await startServerWithSchema(
          {
            name: 'staff-register',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 9,
                name: 'employees',
                fields: [
                  { id: 1, name: 'email', type: 'email', unique: true, required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'EUR', required: true },
                ],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  update: 'authenticated',
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'margaux@staff-register.test' })
        const withoutSalary = await request.post('/api/tables/9/records/upsert', {
          data: {
            records: [
              { fields: { email: 'yanis.ferhat@staff-register.test', name: 'Yanis Ferhat' } },
            ],
            fieldsToMergeOn: ['email'],
          },
        })
        expect(withoutSalary.ok()).toBe(false)
        expect(await withoutSalary.text()).not.toContain('salary')
        const withoutName = await request.post('/api/tables/9/records/upsert', {
          data: {
            records: [{ fields: { email: 'yanis.ferhat@staff-register.test' } }],
            fieldsToMergeOn: ['email'],
          },
        })
        expect(withoutName.status()).toBe(400)
        const body = await withoutName.text()
        expect(body).toContain('name')
        expect(body).not.toContain('salary')
        expect((await executeQuery('SELECT id FROM employees')).rows).toEqual([])
      })
    }
  )
})

test.describe('US-RECORDS-API-UPSERT-RECORDS: an upsert admits whom a create and an update admit', () => {
  test(
    'API-TABLES-RECORDS-UPSERT-018: an upsert on a row-level table admits each caller exactly as a create and an update of its records do, and writes only for those it admits',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and two open cases per caller
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        `INSERT INTO cases (id, title, status) VALUES ${PARITY_CALLERS.map(
          (caller) =>
            `('${caller}-a', '${caller} patched case', 'open'), ('${caller}-b', '${caller} merged case', 'open')`
        ).join(', ')}`
      )

      // AND (control): Rémi's cases are open to him before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller files a case and amends one through the records,
      // then does the same through an upsert merged on the title
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        create: (
          await request.post('/api/tables/cases/records', {
            data: { fields: { title: `${caller} created case`, status: 'open' } },
          })
        ).status(),
        upsertCreate: (
          await request.post('/api/tables/cases/records/upsert', {
            data: {
              records: [{ fields: { title: `${caller} upserted case`, status: 'open' } }],
              fieldsToMergeOn: ['title'],
            },
          })
        ).status(),
        update: (
          await request.patch(`/api/tables/cases/records/${caller}-a`, {
            data: { fields: { note: 'patched' } },
          })
        ).status(),
        upsertMerge: (
          await request.post('/api/tables/cases/records/upsert', {
            data: {
              records: [{ fields: { title: `${caller} merged case`, note: 'merged' } }],
              fieldsToMergeOn: ['title'],
            },
          })
        ).status(),
      }))

      // THEN: the upsert admits exactly whom the create and the update admit —
      // Ada through her assignment role, Olu through his group, nobody else
      const admitted = { create: 201, upsertCreate: 200, update: 200, upsertMerge: 200 }
      const refused = { create: 404, upsertCreate: 404, update: 404, upsertMerge: 404 }
      expect(answers).toEqual({
        assigned: admitted,
        groupMember: admitted,
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: only the admitted callers' upserts were written
      const upserted = await executeQuery(
        "SELECT title FROM cases WHERE title LIKE '% upserted case' OR note = 'merged' ORDER BY title"
      )
      expect(upserted.rows.map((row) => row.title)).toEqual([
        'assigned merged case',
        'assigned upserted case',
        'groupMember merged case',
        'groupMember upserted case',
      ])
    }
  )
})

/**
 * A workshop's quote desk: the quotes are a scope table whose fields only the
 * admin and the invoicing role read, while a member may write them. A member
 * lists only the quotes a grant gives him the invoicing role on, and a quote
 * his list does not admit is, to his upsert, a quote that does not exist: an
 * upsert matching only that quote answers exactly as an upsert matching none,
 * and the quote is left as it was.
 *
 * A merge field the member's own role may not read is refused before any
 * lookup, whatever rows hold the value, so every upsert of his on the desk
 * answers the same `404`.
 */
const quoteDeskApp = {
  name: 'atelier-nord-quote-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
          { field: 'amount', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
        ],
      },
    },
  ],
} as const

/** Hugo Martin, who holds the app's member role. */
const HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** Upsert one quote, merged on its reference, as the signed-in caller. */
const upsertQuote = (request: APIRequestContext, fields: Record<string, unknown>) =>
  request.post('/api/tables/quotes/records/upsert', {
    data: { records: [{ fields }], fieldsToMergeOn: ['reference'] },
  })

/**
 * Three quotes, created by the signed-in admin, with Hugo granted the
 * invoicing role on DV-2026-0142 and DV-2026-0081 — never on DV-2026-0072.
 * Answers each quote's id by its reference.
 */
const seedQuoteDesk = async (
  request: APIRequestContext,
  hugoId: string
): Promise<Readonly<Record<string, string>>> => {
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugoId,
        table_slug: 'quotes',
        record_ids: [ids['DV-2026-0142'], ids['DV-2026-0081']],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  return ids
}

/** Hugo's upserts on a reference no quote holds and on the one he may not list. */
const upsertMissingAndKept = async (request: APIRequestContext) => {
  const missing = await upsertQuote(request, { reference: 'DV-2026-0999', amount: 4100 })
  const kept = await upsertQuote(request, { reference: 'DV-2026-0072', amount: 1 })
  return {
    missing: { status: missing.status(), body: await missing.text() },
    kept: { status: kept.status(), body: await kept.text() },
  }
}

test.describe('US-RECORDS-API-UPSERT-RECORDS: a quote its writer may not list is, to his upsert, a quote that does not exist', () => {
  test(
    'API-TABLES-RECORDS-UPSERT-019: an upsert matching only a record its writer’s list does not admit answers exactly as an upsert matching no record, and leaves that record as it was',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three quotes, and Hugo, an app member granted the invoicing role
      // on DV-2026-0142 and DV-2026-0081 — never on DV-2026-0072
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids = await seedQuoteDesk(request, hugo.user.id)

      // CONTROL: an upsert of the admin's on DV-2026-0072 updates it
      const asAdmin = await upsertQuote(request, { reference: 'DV-2026-0072', amount: 9800 })
      expect(asAdmin.status()).toBe(200)
      expect(((await asAdmin.json()) as { updated?: number }).updated).toBe(1)

      // WHEN: Hugo lists the quotes
      await signIn(HUGO)
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }

      // CONTROL: he lists the two quotes his grant admits, not DV-2026-0072
      expect(listed.records.map((quote) => String(quote.id)).sort()).toEqual(
        [ids['DV-2026-0142'], ids['DV-2026-0081']].sort()
      )

      // WHEN: he upserts on a reference no quote holds, then on DV-2026-0072's
      const { missing, kept } = await upsertMissingAndKept(request)

      // THEN: DV-2026-0072 answers exactly as the reference no quote holds
      expect(kept).toEqual(missing)

      // AND: DV-2026-0072 is left as the admin wrote it
      const { rows } = await executeQuery('SELECT amount FROM quotes WHERE id = $1', [
        ids['DV-2026-0072'],
      ])
      expect(Number(rows[0]?.amount)).toBe(9800)
    }
  )
})

test.describe('US-RECORDS-API-UPSERT-RECORDS: an upsert error names only the fields its writer may read', () => {
  test(
    'API-TABLES-RECORDS-UPSERT-020: an upsert that leaves out a required field its writer may not read is refused without naming that field, while a missing required field she may read is still named',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a staff register whose salary is required and readable by admins only,
      // and Margaux, a member who may create and update staff records
      await startServerWithSchema({
        name: 'staff-register',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'employees',
            fields: [
              { id: 1, name: 'email', type: 'email', unique: true, required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'salary', type: 'currency', currency: 'EUR', required: true },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'margaux@staff-register.test' })
      const upsert = (fields: Record<string, unknown>) =>
        request.post('/api/tables/9/records/upsert', {
          data: { records: [{ fields }], fieldsToMergeOn: ['email'] },
        })

      // WHEN: she upserts a new hire with her name and email, the fields she may write
      const withoutSalary = await upsert({
        email: 'yanis.ferhat@staff-register.test',
        name: 'Yanis Ferhat',
      })

      // THEN: it is refused, and the answer never names the salary she may not read
      expect(withoutSalary.ok()).toBe(false)
      expect(await withoutSalary.text()).not.toContain('salary')

      // WHEN (control): she leaves out the name too
      const withoutName = await upsert({ email: 'yanis.ferhat@staff-register.test' })

      // THEN (control): the missing name, which she may read, is still named — and the salary is not
      expect(withoutName.status()).toBe(400)
      const body = await withoutName.text()
      expect(body).toContain('name')
      expect(body).not.toContain('salary')

      // AND: no record was written
      expect((await executeQuery('SELECT id FROM employees')).rows).toEqual([])
    }
  )
})
